import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { GameData } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import { makeIndex, summarize } from "./build.ts";
import type { DamageSettings, WeaponStats } from "./damage.ts";
import { CONDITIONS, DEFAULT_SHELL_SHARE, uptimeOf, ELEMENT_PER_MOTION, damageFromLevels, damageIndex, damageOfSummary, defaultDamageSettings, elementRateOf, levelsByKey, topSharpness, weaponStats } from "./damage.ts";
import { loadSolver } from "./highs.ts";
import type { SearchInput, Solver } from "./search.ts";
import { checkHit, search } from "./search.ts";
import { AFFINITY_SKILLS } from "./weaponRules.ts";
import { rankTalismans } from "./talismanTools.ts";

const data = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8")) as GameData;
const ix = makeIndex(data);
const di = damageIndex(ix);
const sid = (ko: string) => {
  const s = data.skills.find((x) => x.name.ko === ko);
  if (!s) throw new Error(`스킬 ${ko} 없음`);
  return s.id;
};
const wid = (ko: string) => data.weapons.find((x) => x.name.ko === ko)!.id;
const levels = (o: Record<string, number>) => levelsByKey(ix, Object.entries(o).map(([n, level]) => ({ skillId: sid(n), level })));

const plain: WeaponStats = {
  kind: "great-sword",
  attack: 200,
  affinity: 0,
  element: null,
  sharpness: { red: 50, orange: 50, yellow: 50, green: 50, blue: 50, white: 50, purple: 0 },
  handicraft: [5],
};
const exact: DamageSettings = { ...defaultDamageSettings(), weakPoint: 1, wound: 0, charmAttack: 0, mealAttack: 0 };

describe("대미지 공식", () => {
  it("건랜스 포격: 공격력만 타고 회심·슈퍼회심은 무관 (사용자 규칙 2026-12-18)", () => {
    const gl: WeaponStats = { ...plain, kind: "gunlance" };
    const all = { ...exact, shellShare: 1 };
    const a = damageFromLevels(di, gl, levels({ 포술: 3 }), all);
    const crit = damageFromLevels(di, gl, levels({ 포술: 3, 간파: 5, 슈퍼회심: 5 }), all);
    expect(crit.hit).toBeCloseTo(a.hit, 9); // 포격만이면 회심 스킬은 0
    const atk = damageFromLevels(di, gl, levels({ 포술: 3, 역습: 3 }), { ...all, uptime: { counter: 1 } });
    expect(atk.hit / a.hit).toBeCloseTo(atk.attack / a.attack, 9); // 공격력만큼 그대로 오른다
    // 포격 비중 0 이면 예전 계산(칼날)과 같고, 기본 비중은 건랜스만 0.6
    const blade = damageFromLevels(di, gl, levels({ 포술: 3, 간파: 5 }), { ...exact, shellShare: 0 });
    expect(blade.hit).toBeCloseTo(blade.blade, 9);
    expect(DEFAULT_SHELL_SHARE.gunlance).toBe(0.6);
    expect(damageFromLevels(di, plain, levels({}), exact).shellShare).toBe(0);
    // 포격 1발 = 공격력 × 모션값 (예리도·육질 무관, 포술 3 기준) — 수련장 로그 2026-12-18
    expect(a.shell).toBeCloseTo((a.attack * 30) / 100, 9);
  });

  it("도전자·교격 기본 가동률: 분노 75%, 교격은 회피를 자주 쓰는 무기만 높게 (2026-12-23)", () => {
    const s = defaultDamageSettings();
    expect(uptimeOf(s, "enraged", "great-sword")).toBe(0.75);
    expect(uptimeOf(s, "adrenaline", "dual-blades")).toBe(0.75);
    for (const kind of ["long-sword", "bow"] as const) expect(uptimeOf(s, "adrenaline", kind)).toBe(0.6);
    // 랜스는 교격·공격적인 방어 모두 80%, 건랜스는 공격적인 방어만 80% (사용자 실사용 체감), 다른 가드 무기는 그대로 20%
    expect(uptimeOf(s, "adrenaline", "lance")).toBe(0.4);
    expect(uptimeOf(s, "guard", "lance")).toBe(0.6);
    expect(uptimeOf(s, "guard", "gunlance")).toBe(0.6);
    // 사용자가 잰 값에 맞춘 나머지 기본값 (2026-12-23)
    expect((["stamina", "burst", "meal", "enraged", "counter", "fullHealth", "bind"] as const).map((c) => uptimeOf(s, c, "lance"))).toEqual([0.6, 0.7, 0.65, 0.75, 0.35, 0.2, 0.4]);
    expect((["counter", "burst", "bind", "enraged"] as const).map((c) => uptimeOf(s, c, "gunlance"))).toEqual([0.8, 0.6, 0.45, 0.75]);
    expect(uptimeOf(s, "adrenaline", "gunlance")).toBe(0.35);
    expect(uptimeOf(s, "guard", "charge-blade")).toBe(0.2);
    expect(uptimeOf(s, "adrenaline", "great-sword")).toBe(0.3);
    expect(uptimeOf({ ...s, uptime: { adrenaline: 0.7 } }, "adrenaline", "lance")).toBe(0.7);
  });

  it("건랜스 기본 가동률: 체력 가득은 짧고 붉은 체력은 길다, 직접 넣은 값이 먼저 (사용자 실전 2026-12-18)", () => {
    const s = defaultDamageSettings();
    expect(uptimeOf(s, "fullHealth", "gunlance")).toBe(0.15);
    expect(uptimeOf(s, "redHealth", "gunlance")).toBe(0.55);
    expect(uptimeOf(s, "fullHealth", "sword-shield")).toBe(0.5);
    expect(uptimeOf({ ...s, uptime: { fullHealth: 0.8 } }, "fullHealth", "gunlance")).toBe(0.8);
  });

  it("암기소의 힘: 괴력의 씨앗(+10)과 겹쳐 실제 이득은 +5 / +20, 씨앗 0 이면 +15 / +30 (사용자 2026-12-19)", () => {
    const on = { ...exact, uptime: { meal: 1 } };
    const base = damageFromLevels(di, plain, levels({}), on).attack;
    expect(damageFromLevels(di, plain, levels({ "암기소의 힘": 1 }), on).attack - base).toBeCloseTo(5, 9);
    expect(damageFromLevels(di, plain, levels({ "암기소의 힘": 2 }), on).attack - base).toBeCloseTo(20, 9);
    const noSeed = { ...on, seedAttack: 0 };
    expect(damageFromLevels(di, plain, levels({ "암기소의 힘": 2 }), noSeed).attack - base).toBeCloseTo(30, 9);
  });

  it("연격: 5회 연속 명중 뒤 공격력·속성 (무기군별 표) × 가동률 (2026-12-19)", () => {
    const on = { ...exact, uptime: { burst: 1 } };
    const base = damageFromLevels(di, plain, levels({}), on);
    const gs5 = damageFromLevels(di, plain, levels({ 연격: 5 }), on);
    expect(gs5.attack - base.attack).toBeCloseTo(18, 9);
    expect(gs5.conditions).toContain("burst");
    const ls: WeaponStats = { ...plain, kind: "long-sword", element: { type: "fire", value: 30 } };
    const lsBase = damageFromLevels(di, ls, levels({}), on);
    const ls1 = damageFromLevels(di, ls, levels({ 연격: 1 }), on);
    expect(ls1.attack - lsBase.attack).toBeCloseTo(8, 9);
    expect(ls1.element - lsBase.element).toBeCloseTo(6, 9);
    const half = damageFromLevels(di, ls, levels({ 연격: 1 }), { ...exact, uptime: { burst: 0.5 } });
    expect(half.attack - lsBase.attack).toBeCloseTo(4, 9);
  });

  it("흑식룡의 힘Ⅰ: 광룡증 극복 뒤 회심률 +15, 공격력 그대로 (수련장 2차 로그)", () => {
    const s = { ...exact, uptime: { overcome: 1 } };
    const r = damageFromLevels(di, plain, levels({ "흑식룡의 힘": 1 }), s);
    expect(r.attack).toBeCloseTo(200, 6);
    expect(r.affinity).toBe(15);
    const r2 = damageFromLevels(di, plain, levels({ "흑식룡의 힘": 2 }), s);
    expect(r2.attack).toBeCloseTo(215, 6);
    expect(r2.affinity).toBe(15);
  });

  it("수련장 로그와 같음: SIM-03 랜스, 스킬 없이 / 다 켜고 (2026-12-17)", () => {
    // 게임 로그: 공격력 263.24 → 308.24, 회심률 10 → 25, 속성 58.8 → 80.86
    const lance: WeaponStats = { ...plain, kind: "lance", attack: 220, affinity: 10, element: { type: "thunder", value: 44 } };
    const off = Object.fromEntries(CONDITIONS.map((c) => [c.id, 0]));
    const lv = levels({ 공격: 5, 도전자: 5, 역습: 3, "번개속성 공격 강화": 3, 전화위복: 3, "완전 충전": 1, "주인의 혼": 1, "거극룡의 묵시록": 1 });
    const base: DamageSettings = { ...defaultDamageSettings(), uptime: { ...off, fullHealth: 1, guts: 1 }, weakPoint: 0, wound: 0 };
    const a = damageFromLevels(di, lance, lv, base);
    expect(a.attack).toBeCloseTo(263.24, 6); // 220 × 1.04 × 1.05 + 9 + 3 + 부적 6 + 식사 5
    expect(a.affinity).toBe(10);
    expect(a.element).toBeCloseTo(58.8, 6); // 44 × 1.2 + 6
    const all = { ...base, uptime: { ...base.uptime, enraged: 1, counter: 1, coalescence: 1 } };
    const b = damageFromLevels(di, lance, lv, all);
    expect(b.attack).toBeCloseTo(308.24, 6); // + 도전자 20 + 역습 25
    expect(b.affinity).toBe(25); // + 도전자 15
    expect(b.element).toBeCloseTo(80.86, 2); // 44 × 1.2 × 1.15(전화위복) × 1.2(선전호응Ⅰ) + 6 + 2
  });

  it("기술별 속성 배율: 직접 넣으면 그 값, 비우면 무기종 데이터 × 모션값", () => {
    // 랜스 찌르기 1 (모션값 26, 속성 배율 1.2) — SIM-03 수련장 로그의 속성 대미지와 같은 계산
    const lance: WeaponStats = { ...plain, kind: "lance", attack: 220, affinity: 0, element: { type: "thunder", value: 44 } };
    const stab = { ...exact, motion: 26, elementRate: 1.2, rawHitzone: 80, elementHitzone: 30, sharpness: "white" as const };
    const r = damageFromLevels(di, lance, new Map(), stab);
    expect(r.hit).toBeCloseTo(220 * 1.32 * 0.26 * 0.8 + 44 * 1.15 * 1.2 * 0.3, 6);
    // 비우면: 랜스 2.49 × 모션값 26/100
    expect(elementRateOf({ ...stab, elementRate: null }, "lance")).toBeCloseTo(3.83 * 0.26, 9);
    // 예전 저장값(필드 없음)도 데이터 평균, 활·보우건은 데이터가 없어 1
    const { elementRate: _, ...old } = defaultDamageSettings();
    expect(elementRateOf(old, "great-sword")).toBeCloseTo(1.39 * 0.9, 9);
    expect(elementRateOf(old, "bow")).toBe(1);
    // 모션값 1당 속성: 쌍검이 가장 크고 대검이 가장 작다
    const per = Object.values(ELEMENT_PER_MOTION);
    expect(ELEMENT_PER_MOTION["dual-blades"]).toBe(Math.max(...per));
    expect(ELEMENT_PER_MOTION["great-sword"]).toBe(Math.min(...per));
  });

  it("수련장 로그와 같음: SIM-02 해머, 세로 휘두르기 1 (2026-12-17 MHWilds Analytics)", () => {
    // 게임 로그: 무기 공격력 300.988, 하양 1.32, 육질 80 / 속성 30, 모션값 41, 비회심 142.4 · 회심 194.5
    const hammer: WeaponStats = { ...plain, kind: "hammer", attack: 239, affinity: 0, element: { type: "dragon", value: 35 } };
    const off = Object.fromEntries(CONDITIONS.map((c) => [c.id, 0]));
    const s: DamageSettings = {
      ...defaultDamageSettings(),
      uptime: { ...off, fullHealth: 1, stamina: 1, guts: 1 },
      weakPoint: 1, wound: 0, motion: 41, rawHitzone: 80, elementHitzone: 30, sharpness: "white",
    };
    const lv = levels({ 공격: 5, 슈퍼회심: 5, "약점 특효": 5, "완전 충전": 5, 혼신: 3, "힘의 해방": 4, 역습: 3, 도전자: 1, "주인의 혼": 1, "흑식룡의 힘": 2, "거극룡의 묵시록": 1 });
    const r = damageFromLevels(di, hammer, lv, s);
    // 239 × 1.04 × 1.05 + 9 + 20 + 힘의 부적 6 + 식사 5
    expect(r.attack).toBeCloseTo(300.988, 3);
    expect(r.affinity).toBe(60); // 혼신 30 + 약점 특효 30 (힘의 해방 발동 전)
    expect(r.critMul).toBe(1.4);
    const elem = r.efe * 0.3;
    expect(elem).toBeCloseTo(12.1, 1);
    expect(r.attack * 1.32 * 0.41 * 0.8 + elem).toBeCloseTo(142.4, 1);
    expect(r.attack * 1.32 * 1.4 * 0.41 * 0.8 + elem).toBeCloseTo(194.5, 1);
  });

  it("스킬 수치가 게임 데이터에서 온다", () => {
    expect(ix.skill.get(sid("공격"))!.params!.values[4]).toEqual([104, 9, 0, 0]);
    expect(ix.skill.get(sid("슈퍼회심"))!.params!.values[4][0]).toBe(140);
    expect(di.damageSkills).toContain(sid("도전자"));
    expect(di.damageSkills).toContain(sid("연격")); // 게임 SkillData 는 0, 계산식 표로 넣음 (2026-12-19)
  });

  it("공격·간파·슈퍼회심·약점 특효 손계산과 같음", () => {
    const r = damageFromLevels(di, plain, levels({ 공격: 5, 간파: 5, 슈퍼회심: 5, "약점 특효": 5 }), exact);
    // 공격력 200 × 1.04 + 9 = 217, 회심률 20 + 30 = 50%, 회심 1.4 → 1 + 0.5 × 0.4 = 1.2, 하양 1.32
    expect(r.attack).toBeCloseTo(217, 6);
    expect(r.affinity).toBe(50);
    expect(r.sharpness).toBe("white");
    expect(r.efr).toBeCloseTo(217 * 1.32 * 1.2, 6);
    // 1타 = 물리 × 모션값 90/100 × 육질 60/100
    expect(r.hit).toBeCloseTo(217 * 1.32 * 1.2 * 0.9 * 0.6, 6);
  });

  it("조건부 스킬은 가동률만큼", () => {
    const s = { ...exact, uptime: { enraged: 0.5 } };
    const r = damageFromLevels(di, plain, levels({ 도전자: 5 }), s);
    expect(r.attack).toBeCloseTo(210, 6);
    expect(r.affinity).toBeCloseTo(7.5, 6);
    expect(r.conditions).toEqual(["enraged"]);
  });

  it("마이너스 회심, 속성 강화, 예리도", () => {
    const neg = damageFromLevels(di, { ...plain, affinity: -20 }, new Map(), exact);
    expect(neg.efr).toBeCloseTo(200 * 1.32 * 0.95, 6);
    const fire: WeaponStats = { ...plain, kind: "dual-blades", element: { type: "fire", value: 30 } };
    const r = damageFromLevels(di, fire, levels({ "불속성 공격 강화": 3, "물속성 공격 강화": 3 }), exact);
    expect(r.element).toBeCloseTo(30 * 1.2 + 6, 6);
    // 쌍검 기본: 70% 는 예리도가 한 단계(하양 → 파랑) 떨어진 채 때림
    expect(r.efe).toBeCloseTo((30 * 1.2 + 6) * (1.15 * 0.3 + 1.0625 * 0.7), 6);
    // 예리도 노랑까지, 장인 [4, 1]: 장인 4 까지 노랑, 5 에서 초록
    const bone: WeaponStats = { ...plain, sharpness: { red: 50, orange: 80, yellow: 70, green: 0, blue: 0, white: 0, purple: 0 }, handicraft: [4, 1] };
    expect(topSharpness(bone, 4)).toBe("yellow");
    expect(topSharpness(bone, 5)).toBe("green");
    expect(topSharpness({ ...plain, sharpness: null }, 0)).toBe("white"); // R8 아티아
  });

  it("선전호응Ⅰ·Ⅱ: 분노 중 속성 1.2배 + 20 / 1.3배 + 40 (표시값)", () => {
    const fire: WeaponStats = { ...plain, kind: "dual-blades", element: { type: "fire", value: 30 } };
    const all = { ...exact, uptime: { enraged: 1 } };
    const r1 = damageFromLevels(di, fire, levels({ "거극룡의 묵시록": 1 }), all);
    expect(r1.element).toBeCloseTo(30 * 1.2 + 2, 6);
    expect(r1.conditions).toEqual(["enraged"]);
    const r2 = damageFromLevels(di, fire, levels({ "거극룡의 묵시록": 2 }), all);
    expect(r2.element).toBeCloseTo(30 * 1.3 + 4, 6);
    expect(r2.notCounted).toEqual([]);
    // 가동률 50%: 배율과 더하기를 절반만
    const half = damageFromLevels(di, fire, levels({ "거극룡의 묵시록": 2 }), { ...exact, uptime: { enraged: 0.5 } });
    expect(half.element).toBeCloseTo(30 * 1.15 + 2, 6);
    // 무속성 무기는 영향 없음
    expect(damageFromLevels(di, plain, levels({ "거극룡의 묵시록": 2 }), all).element).toBe(0);
  });

  it("전화위복: 무기군별 속성 배율 (중량 1.1/1.2/1.3, 경량 1.05/1.1/1.15)", () => {
    expect(ix.skill.get(sid("전화위복"))!.params!.values).toEqual([[110, 105, 105, 0], [120, 110, 110, 0], [130, 115, 115, 0]]);
    expect(di.damageSkills).toContain(sid("전화위복"));
    const all = { ...exact, uptime: { coalescence: 1 } };
    const gs: WeaponStats = { ...plain, element: { type: "ice", value: 40 } };
    const db: WeaponStats = { ...gs, kind: "dual-blades" };
    const ls: WeaponStats = { ...gs, kind: "long-sword" };
    const cb: WeaponStats = { ...gs, kind: "charge-blade" };
    expect(damageFromLevels(di, gs, levels({ 전화위복: 1 }), all).element).toBeCloseTo(40 * 1.1, 6);
    expect(damageFromLevels(di, gs, levels({ 전화위복: 3 }), all).element).toBeCloseTo(40 * 1.3, 6);
    expect(damageFromLevels(di, cb, levels({ 전화위복: 2 }), all).element).toBeCloseTo(40 * 1.2, 6);
    expect(damageFromLevels(di, db, levels({ 전화위복: 3 }), all).element).toBeCloseTo(40 * 1.15, 6);
    expect(damageFromLevels(di, ls, levels({ 전화위복: 2 }), all).element).toBeCloseTo(40 * 1.1, 6);
    const r = damageFromLevels(di, gs, levels({ 전화위복: 3 }), { ...exact, uptime: { coalescence: 0.5 } });
    expect(r.element).toBeCloseTo(40 * 1.15, 6);
    expect(r.conditions).toEqual(["coalescence"]);
    expect(r.notCounted).toEqual([]);
    // 물리와 무속성 무기는 영향 없음
    expect(damageFromLevels(di, gs, levels({ 전화위복: 3 }), all).attack).toBe(200);
    expect(damageFromLevels(di, plain, levels({ 전화위복: 3 }), all).element).toBe(0);
  });

  it("공격적인 방어(수세주)는 가드할 수 있는 무기에만 효과", () => {
    const all = { ...exact, uptime: { guard: 1 } };
    const on = (kind: WeaponStats["kind"]) => damageFromLevels(di, { ...plain, kind }, levels({ "공격적인 방어": 1 }), all);
    for (const kind of ["great-sword", "lance", "gunlance", "charge-blade", "sword-shield"] as const) expect(on(kind).attack).toBeGreaterThan(200);
    for (const kind of ["long-sword", "hammer", "switch-axe", "dual-blades", "light-bowgun"] as const) {
      expect(on(kind).attack).toBe(200);
      expect(on(kind).conditions).toEqual([]);
    }
  });

  it("아티아 속성은 표시값 / 10, 상태 이상은 속성 대미지 아님", () => {
    const w = ix.weapon.get(wid("아티아 쌍검 (R8)"))!;
    expect(weaponStats(w, { attack: 190, affinity: 5, element: { type: "fire", value: 300 } }).element).toEqual({ type: "fire", value: 30 });
    expect(weaponStats(w, { attack: 190, affinity: 5, element: { type: "poison", value: 300 } }).element).toBeNull();
  });

  it("계산하지 않은 스킬을 알려 줌", () => {
    const r = damageFromLevels(di, plain, levels({ "속성 변환": 1, 공격: 1 }), exact);
    expect(r.notCounted).toEqual(["속성 변환"]);
  });
});

describe("속성 회심·예리도 유지·속성 우선도", () => {
  const fire = (kind: WeaponStats["kind"], affinity = 100): WeaponStats => ({ ...plain, kind, affinity, element: { type: "fire", value: 30 } });

  it("회심격【속성】은 회심률만큼 속성에 곱하고, 중량 무기군이 더 큼", () => {
    const rate = (kind: WeaponStats["kind"], lv: number, aff = 100) =>
      damageFromLevels(di, fire(kind, aff), levels({ "회심격【속성】": lv }), exact).efe / damageFromLevels(di, fire(kind, aff), levels({}), exact).efe;
    expect([1, 2, 3].map((l) => +rate("dual-blades", l).toFixed(4))).toEqual([1.05, 1.1, 1.15]);
    expect([1, 2, 3].map((l) => +rate("great-sword", l).toFixed(4))).toEqual([1.07, 1.14, 1.21]);
    expect(rate("dual-blades", 3, 50)).toBeCloseTo(1.075, 9);
    expect(rate("dual-blades", 3, -20)).toBeCloseTo(1, 9);
  });

  it("예리도 유지 스킬은 떨어진 채 때리는 비율을 줄이고, 비율 0 인 무기엔 영향 없음", () => {
    const s = { ...defaultDamageSettings(), sharpDrop: 0.4 };
    const efr = (o: Record<string, number>, set = s) => damageFromLevels(di, { ...fire("dual-blades"), sharpness: null }, levels(o), set).efr;
    const none = efr({});
    for (const o of [{ 명검: 3 }, { "칼날 연마": 3 }, { "달인의 재주": 1 }] as Record<string, number>[]) expect(efr(o)).toBeGreaterThan(none);
    const full = efr({}, { ...s, sharpDrop: 0 });
    expect(none / full).toBeCloseTo((1.32 * 0.6 + 1.2 * 0.4) / 1.32, 9);
    expect(efr({ 명검: 3 }, { ...s, sharpDrop: 0 })).toBe(full);
    const gs = { ...fire("great-sword"), sharpness: null };
    expect(damageFromLevels(di, gs, levels({ 명검: 3 }), defaultDamageSettings()).efr).toBe(damageFromLevels(di, gs, levels({}), defaultDamageSettings()).efr);
  });

  it("속성 우선도는 순위 값만 바꾸고 보여 주는 대미지는 그대로", () => {
    const at = (elementFocus: number | null, kind: WeaponStats["kind"] = "dual-blades") => damageFromLevels(di, fire(kind), levels({}), { ...defaultDamageSettings(), elementFocus });
    expect(at(1).score).toBeCloseTo(at(1).hit, 9);
    expect(at(3).hit).toBe(at(1).hit);
    expect(at(null).score).toBeGreaterThan(at(null).hit); // 쌍검 기본
    expect(at(null, "great-sword").score).toBeCloseTo(at(null, "great-sword").hit, 9);
  });
});

describe("대미지 목표 탐색", () => {
  let solve: Solver;
  beforeAll(async () => {
    solve = await loadSolver();
  });

  const talismans: OwnedTalisman[] = [
    { rarity: 8, skills: [{ skillId: sid("공격"), level: 3 }], slots: [{ kind: "weapon", size: 1 }, { kind: "armor", size: 1 }], favorite: false },
    { rarity: 7, skills: [{ skillId: sid("간파"), level: 2 }], slots: [{ kind: "armor", size: 2 }], favorite: false },
    { rarity: 6, skills: [{ skillId: sid("귀마개"), level: 2 }], slots: [], favorite: false },
  ];
  const weapon = weaponStats(ix.weapon.get(wid("아티아 대검 (R8)"))!, { attack: 250, affinity: 5, element: null });
  const input = (over: Partial<SearchInput> = {}): SearchInput => ({
    ix,
    weaponId: wid("아티아 대검 (R8)"),
    talismans,
    transcended: [],
    required: [{ skillId: sid("귀마개"), level: 3 }],
    damage: { weapon, settings: defaultDamageSettings() },
    limit: 3,
    ...over,
  });

  it("조건을 지키고, 대미지 순으로, 슬롯 목표의 최선보다 대미지가 크거나 같음", () => {
    const out = search(input(), solve);
    expect(out.status).toBe("ok");
    for (const h of out.hits) {
      expect(checkHit(input(), h)).toEqual([]);
      expect(h.damage).toBeCloseTo(damageOfSummary(ix, summarize(h.build, ix), weapon, defaultDamageSettings()).hit, 9);
    }
    const ds = out.hits.map((h) => h.damage!);
    expect([...ds].sort((a, b) => b - a)).toEqual(ds);
    const slotBest = search({ ...input(), damage: undefined, limit: 1 }, solve).hits[0];
    // 솔버 허용 차이(DAMAGE_GAP)가 있어서 0.2% 여유
    expect(ds[0]).toBeGreaterThanOrEqual(damageOfSummary(ix, summarize(slotBest.build, ix), weapon, defaultDamageSettings()).hit * 0.998);
  }, 60_000);

  it("호석 순위 1위 = 모든 호석으로 찾은 최선", () => {
    const r = rankTalismans(input(), solve);
    const best = search({ ...input(), includeCrafted: false, limit: 1 }, solve).hits[0];
    expect(Math.abs(r.entries[0].outcome.damage! - best.damage!) / best.damage!).toBeLessThan(0.002);
    expect(r.entries[0].estimated).toBe(false);
  }, 60_000);
});

describe("무기종 규칙", () => {
  let solve: Solver;
  beforeAll(async () => {
    solve = await loadSolver();
  });
  const decoSkills = (id: number | null) => (id === null ? [] : ix.decoration.get(id)!.skills.map((s) => s.skillId));

  it("태도 대미지 탐색은 수세(공격적인 방어)가 붙은 장식주를 고르지 않고, 같은 값이면 명검·장인을 고른다", () => {
    const w = ix.weapon.get(wid("아티아 태도 (R8)"))!;
    const weapon = weaponStats(w, { attack: 250, affinity: 5, element: { type: "dragon", value: 400 } });
    const out = search({ ix, weaponId: w.id, talismans: [], transcended: [], required: [], damage: { weapon, settings: defaultDamageSettings() }, limit: 2 }, solve);
    expect(out.status).toBe("ok");
    for (const h of out.hits) {
      const decos = [...h.build.weaponDecorations, ...ARMOR_PARTS.flatMap((p) => h.build.armor[p]?.decorations ?? [])];
      expect(decos.flatMap(decoSkills)).not.toContain(sid("공격적인 방어"));
      // 파룡 3 을 주는 3슬롯 장식주는 덤으로 명검이나 장인이 붙은 것
      for (const d of h.build.weaponDecorations) {
        if (d === null) continue;
        const sk = decoSkills(d);
        if (sk.includes(sid("용속성 공격 강화")) && ix.decoration.get(d)!.slot === 3 && sk.length === 1) throw new Error("덤 없는 파룡주Ⅲ 대신 파룡-명검·장인주가 나와야 함");
      }
    }
  }, 60_000);

  it("쌍검은 혼신을 일부러 끼우지 않고 속성·연격·선전호응·전화위복 쪽을 고른다", () => {
    const w = ix.weapon.get(wid("아티아 쌍검 (R8)"))!;
    for (const [attack, value] of [[200, 350], [220, 500]]) {
      const weapon = weaponStats(w, { attack, affinity: 5, element: { type: "fire", value } });
      const find = (elementFocus: number | null) =>
        search({ ix, weaponId: w.id, talismans: [], transcended: [], required: [], damage: { weapon, settings: { ...defaultDamageSettings(), elementFocus } }, limit: 1 }, solve).hits[0];
      const hit = find(null);
      const s = summarize(hit.build, ix);
      const lv = (n: string) => s.skills.find((x) => x.skillId === sid(n))?.level ?? 0;
      // 혼신·완전 충전은 방어구에 붙어 오는 것만, 장식주로는 끼우지 않음.
      // 분노 기본 75% (2026-12-23) 부터 선전호응Ⅱ가 유리해 고그마 4부위를 고르고, 고그암α 에 혼신 2 가 붙어 온다
      expect(ARMOR_PARTS.flatMap((p) => hit.build.armor[p]?.decorations ?? []).flatMap(decoSkills)).not.toContain(sid("혼신"));
      expect(ARMOR_PARTS.flatMap((p) => hit.build.armor[p]?.decorations ?? []).flatMap(decoSkills)).not.toContain(sid("완전 충전"));
      expect(lv("연격")).toBe(5);
      expect(lv("전화위복")).toBeGreaterThanOrEqual(2);
      expect(lv("불속성 공격 강화")).toBe(3);
      expect(lv("회심격【속성】")).toBeGreaterThanOrEqual(1);
      expect(s.bonuses.find((b) => b.skillId === sid("거극룡의 묵시록"))?.level ?? 0).toBe(2);
      // 속성을 먼저 골라도 대미지 손해는 작다 (분노 75% 기본값에서 최대 3.3%, 예전 기본값에서는 3% 안쪽)
      expect(hit.damage!).toBeGreaterThan(find(1).damage! * 0.96);
    }
  }, 60_000);

  it("쌍검 대미지 탐색은 명검 3·달인의 재주 1·칼날 연마 3 중 하나를 꼭 넣고, 직접 고르거나 못 맞추면 규칙을 푼다", () => {
    const w = ix.weapon.get(wid("아티아 쌍검 (R8)"))!;
    const weapon = weaponStats(w, { attack: 220, affinity: 5, element: { type: "dragon", value: 400 } });
    const run = (required: SearchInput["required"], limit = 1) =>
      search({ ix, weaponId: w.id, talismans: [], transcended: [], required, damage: { weapon, settings: defaultDamageSettings() }, limit }, solve).hits.map((h) => {
        const s = summarize(h.build, ix).skills;
        return (n: string) => s.find((x) => x.skillId === sid(n))?.level ?? 0;
      });
    const kept = (lv: (n: string) => number) => lv("명검") >= 3 || lv("달인의 재주") >= 1 || lv("칼날 연마") >= 3;
    const hits = run([], 3);
    expect(hits.length).toBe(3);
    for (const lv of hits) expect(kept(lv)).toBe(true);
    // 직접 고른 레벨을 따름
    expect(run([{ skillId: sid("칼날 연마"), level: 1 }])[0]("칼날 연마")).toBeGreaterThanOrEqual(1);
    // 무기 슬롯이 없어서 못 맞추는 무기는 규칙 없이라도 결과를 냄
    const bare = data.weapons.find((x) => x.kind === "dual-blades" && x.slots.length <= 1 && (x.slots[0] ?? 0) <= 1 && !x.skills.some((k) => ["명검", "달인의 재주", "칼날 연마"].map(sid).includes(k.skillId)))!;
    const out = search({ ix, weaponId: bare.id, talismans: [], transcended: [], required: [], damage: { weapon: weaponStats(bare), settings: defaultDamageSettings() }, limit: 1 }, solve);
    expect(out.status).toBe("ok");
  }, 60_000);

  it("대검·해머는 집중 3 을 자동으로 넣는다", () => {
    for (const name of ["아티아 대검 (R8)", "아티아 해머 (R8)"]) {
      const w = ix.weapon.get(wid(name))!;
      const hit = search({ ix, weaponId: w.id, talismans: [], transcended: [], required: [], limit: 1 }, solve).hits[0];
      expect(summarize(hit.build, ix).skills.find((s) => s.skillId === sid("집중"))?.level ?? 0).toBeGreaterThanOrEqual(3);
    }
  }, 60_000);

  it("건랜스는 포술 3·포탄 장전 2·귀마개 2 를 자동으로 넣는다", () => {
    const w = ix.weapon.get(wid("아티아 건랜스 (R8)"))!;
    const input: SearchInput = { ix, weaponId: w.id, talismans: [], transcended: [], required: [{ skillId: sid("공격"), level: 3 }], limit: 1 };
    const hit = search(input, solve).hits[0];
    const summary = summarize(hit.build, ix);
    const lv = (n: string) => summary.skills.find((s) => s.skillId === sid(n))?.level ?? 0;
    expect(lv("포술")).toBeGreaterThanOrEqual(3);
    expect(lv("포탄 장전")).toBeGreaterThanOrEqual(2);
    expect(lv("귀마개")).toBeGreaterThanOrEqual(2);
    expect(lv("공격")).toBeGreaterThanOrEqual(3);
  }, 60_000);

  it("랜스·건랜스는 공격적인 방어 3 을 자동으로 넣고, 슬롯이 모자라면 그것만 뺀다 (사용자 2026-12-23)", () => {
    const run = (name: string, extra: Partial<SearchInput> = {}) => {
      const input: SearchInput = { ix, weaponId: wid(name), talismans: [], transcended: [], required: [], limit: 1, ...extra };
      const out = search(input, solve);
      const hit = out.hits[0];
      if (!hit) return null;
      expect(checkHit(input, hit)).toEqual([]);
      const s = summarize(hit.build, ix).skills;
      return (n: string) => s.find((x) => x.skillId === sid(n))?.level ?? 0;
    };
    for (const name of ["아티아 랜스 (R8)", "아티아 건랜스 (R8)"]) expect(run(name)!("공격적인 방어")).toBe(3);
    // 무기 슬롯 3·2·1, 호석 없음: 포술 3·포탄 장전 2 와 함께 못 넣음 → 나머지 필수는 지키고 추천은 나온다
    expect(run("대골총창", { yielding: "keep" })).toBeNull();
    const small = run("대골총창")!;
    expect(small("포술")).toBeGreaterThanOrEqual(3);
    expect(small("포탄 장전")).toBeGreaterThanOrEqual(2);
    expect(small("귀마개")).toBeGreaterThanOrEqual(2);
    expect(small("공격적인 방어")).toBeLessThan(3);
  }, 60_000);

  it("건랜스 순위 값은 스킬로 오른 회심률을 빼고, 보여 주는 대미지에는 그대로 넣는다", () => {
    const gl: WeaponStats = { ...plain, kind: "gunlance", affinity: 10 };
    const none = damageFromLevels(di, gl, levels({}), exact);
    const crit = damageFromLevels(di, gl, levels({ 간파: 5, 슈퍼회심: 5, "약점 특효": 5, 혼신: 3 }), exact);
    expect(crit.score).toBeCloseTo(none.score, 9);
    expect(crit.hit).toBeGreaterThan(none.hit);
    expect(none.score).toBeCloseTo(none.hit, 9); // 무기 자체 회심률은 남김
    // 도전자는 공격력 몫만 순위에 남는다
    const agi = damageFromLevels(di, gl, levels({ 도전자: 5 }), exact);
    expect(agi.score).toBeGreaterThan(none.score);
    expect(agi.score).toBeLessThan(agi.hit);
    // 다른 무기는 순위 값 = 대미지
    const lance = damageFromLevels(di, { ...gl, kind: "lance" }, levels({ 간파: 5 }), exact);
    expect(lance.score).toBeCloseTo(lance.hit, 9);
  });

  it("건랜스는 회심 스킬 대신 공격력 스킬을 고른다 (사용자 2026-12-23: 회심률 상승은 다 필요없음)", () => {
    const w = ix.weapon.get(wid("아티아 건랜스 (R8)"))!;
    const weapon = weaponStats(w, { attack: 250, affinity: 5, element: { type: "fire", value: 300 } });
    const builds: ReturnType<typeof summarize>[] = [];
    const decos: number[][] = [];
    const best = (shellShare: number) => {
      const h = search({ ix, weaponId: w.id, talismans: [], transcended: [], required: [], damage: { weapon, settings: { ...defaultDamageSettings(), shellShare } }, limit: 1 }, solve).hits[0];
      const summary = summarize(h.build, ix);
      builds.push(summary);
      decos.push([...h.build.weaponDecorations, ...ARMOR_PARTS.flatMap((p) => h.build.armor[p]?.decorations ?? [])].flatMap(decoSkills));
      return (n: string) => summary.skills.find((s) => s.skillId === sid(n))?.level ?? 0;
    };
    best(0);
    best(0.5);
    const d = best(DEFAULT_SHELL_SHARE.gunlance!);
    // 포격 비중과 상관없이 회심만 올리는 스킬은 쳐주지 않는다. 귀마개 2 등에 딸려 오는 방어구 스킬은 있을 수 있어 장식주로 끼웠는지를 본다
    for (const b of decos) for (const id of b) expect(AFFINITY_SKILLS).not.toContain(ix.skill.get(id)!.name.ko);
    // 약점 특효는 가동률을 잰 값으로 바꾼 뒤(2026-12-23) 고른 방어구에 2 가 붙어 와서 뺌. 장식주로 안 끼우는지는 위에서 본다
    for (const n of ["슈퍼회심", "간파", "혼신"]) expect(d(n)).toBe(0);
    expect(d("역습")).toBe(3);
    expect(d("귀마개")).toBeGreaterThanOrEqual(2); // 건랜스 필수 (사용자 실전 경험 2026-12-18)
    // 남은 방어구 빈 슬롯은 연찬주 → 지속주로 채움 (최대 레벨까지)
    for (const b of builds) {
      const lv = (n: string) => b.skills.find((x) => x.skillId === sid(n))?.level ?? 0;
      expect(lv("연찬")).toBeLessThanOrEqual(1);
      expect(lv("아이템 사용 강화")).toBeLessThanOrEqual(3);
    }
    expect(d("연찬")).toBe(1);
  }, 60_000);
});
