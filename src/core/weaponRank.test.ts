import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { GameData, WeaponKind } from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import { makeIndex, summarize } from "./build.ts";
import type { DamageSettings, WeaponStats } from "./damage.ts";
import { DEFAULT_MOTION, damageOfSummary, defaultDamageSettings, elementRateOf, weaponStats } from "./damage.ts";
import { loadSolver } from "./highs.ts";
import type { OwnedArtian } from "./profile.ts";
import { newArtian } from "./profile.ts";
import type { SearchInput, Solver } from "./search.ts";
import { checkHit, search } from "./search.ts";
import type { WeaponCandidate, WeaponRankInput } from "./weaponRank.ts";
import { damageBound, rankWeapons, settingsFor, weaponCandidates, weaponDominates } from "./weaponRank.ts";

const data = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8")) as GameData;
const ix = makeIndex(data);
const sid = (ko: string) => {
  const s = data.skills.find((x) => x.name.ko === ko);
  if (!s) throw new Error(`스킬 ${ko} 없음`);
  return s.id;
};
const wid = (ko: string) => {
  const w = data.weapons.find((x) => x.name.ko === ko);
  if (!w) throw new Error(`무기 ${ko} 없음`);
  return w.id;
};

const talismans: OwnedTalisman[] = [
  { rarity: 8, skills: [{ skillId: sid("공격"), level: 3 }], slots: [{ kind: "weapon", size: 1 }, { kind: "armor", size: 1 }], favorite: false },
  { rarity: 7, skills: [{ skillId: sid("간파"), level: 2 }], slots: [{ kind: "armor", size: 2 }], favorite: false },
  { rarity: 6, skills: [{ skillId: sid("귀마개"), level: 2 }], slots: [], favorite: false },
];

let solve: Solver;
beforeAll(async () => {
  solve = await loadSolver();
});

const settings = defaultDamageSettings();
const input = (kind: WeaponKind, over: Partial<WeaponRankInput> = {}, artian: OwnedArtian[] = []): WeaponRankInput => ({
  ix,
  talismans,
  transcended: [],
  required: [],
  includeCrafted: false,
  settings,
  weapons: { kind, artian, top: 5 },
  ...over,
});

/** 한 무기로 따로 대미지 탐색 */
const alone = (c: WeaponCandidate, base: WeaponRankInput, s: DamageSettings = settings) => {
  const { settings: _s, weapons: _w, ...rest } = base;
  const si: SearchInput = {
    ...rest,
    weaponId: c.weaponId,
    ...(c.weaponBonus ? { weaponBonus: c.weaponBonus } : {}),
    limit: 1,
    damage: { weapon: c.stats, settings: s },
  };
  return search(si, solve).hits[0];
};

/** 손계산: 1타 = 물리 기댓값 × 모션값/100 × 물리 육질/100 + 속성 × 속성 회심 × 속성 배율 × 속성 육질/100 */
function byHand(w: WeaponStats, s: DamageSettings, r: { attack: number; affinity: number; critMul: number; elementCritMul: number; sharpness: string | null; element: number }) {
  const raw: Record<string, number> = { red: 0.5, orange: 0.75, yellow: 1, green: 1.05, blue: 1.2, white: 1.32, purple: 1.39 };
  const ele: Record<string, number> = { red: 0.25, orange: 0.5, yellow: 0.75, green: 1, blue: 1.0625, white: 1.15, purple: 1.25 };
  const crit = r.affinity >= 0 ? 1 + (r.affinity / 100) * (r.critMul - 1) : 1 - (-r.affinity / 100) * 0.25;
  const efr = r.attack * raw[r.sharpness!] * crit;
  return (efr * (s.motion ?? DEFAULT_MOTION[w.kind]) * s.rawHitzone) / 10000 + (r.element * ele[r.sharpness!] * (1 + (Math.max(0, r.affinity) / 100) * (r.elementCritMul - 1)) * elementRateOf(s, w.kind) * s.elementHitzone) / 100;
}

describe("무기 후보·지배·상한", () => {
  it("일반 무기 + 수치를 넣은 아티아만 후보", () => {
    const art = { ...newArtian(wid("아티아 대검 (R8)")), attack: 250, affinity: 5 };
    const empty = newArtian(wid("아티아 대검 (R8)"));
    const list = weaponCandidates(ix, "great-sword", [art, empty]);
    expect(list.filter((c) => c.artianUid)).toHaveLength(1);
    expect(list.find((c) => c.artianUid)!.stats.attack).toBe(250);
    expect(list.every((c) => ix.weapon.get(c.weaponId)!.kind === "great-sword")).toBe(true);
    expect(list.some((c) => !c.artianUid && (ix.weapon.get(c.weaponId)!.artianR8 || ix.weapon.get(c.weaponId)!.gogmaArtian))).toBe(false);
  });

  it("공격력만 낮고 나머지가 같은 무기는 밀린다", () => {
    const [a] = weaponCandidates(ix, "long-sword", []).filter((c) => ix.weapon.get(c.weaponId)!.rarity === 8);
    const weaker: WeaponCandidate = { ...a, stats: { ...a.stats, attack: a.stats.attack - 10 } };
    expect(weaponDominates(ix, a, weaker)).toBe(true);
    expect(weaponDominates(ix, weaker, a)).toBe(false);
    // 속성이 다르면 어느 쪽도 밀리지 않음
    if (a.stats.element) {
      const other: WeaponCandidate = { ...weaker, stats: { ...weaker.stats, element: { type: a.stats.element.type === "fire" ? "water" : "fire", value: 99 } } };
      expect(weaponDominates(ix, a, other)).toBe(false);
    }
  });

  it("약점 속성이 아니면 다른 속성 육질을 쓴다", () => {
    const w: WeaponStats = { kind: "long-sword", attack: 200, affinity: 0, element: { type: "fire", value: 30 }, sharpness: null, handicraft: [] };
    expect(settingsFor(settings, w, { weakElement: "fire", otherElementHitzone: 5 }).elementHitzone).toBe(settings.elementHitzone);
    expect(settingsFor(settings, w, { weakElement: "water", otherElementHitzone: 5 }).elementHitzone).toBe(5);
    expect(settingsFor(settings, { ...w, element: null }, { weakElement: "water", otherElementHitzone: 5 })).toBe(settings);
  });
});

describe("무기별 최대 대미지 순위", () => {
  // 대표 무기 3종 (사용자가 정한 1차 검증 무기에서 하나씩). 빠르게 돌리려고 머리·몸통·팔은 고정
  const fixed: Partial<Record<"head" | "chest" | "arms", number>> = {};

  for (const kind of ["great-sword", "long-sword", "hammer"] as WeaponKind[]) {
    it(`${kind}: 순위표 값 = 그 빌드의 손계산, 대미지 순, 상한 이하`, () => {
      // 고정할 방어구: 레어도 8 중 방어력이 가장 높은 것
      for (const part of ["head", "chest", "arms"] as const) {
        fixed[part] = [...data.armor].filter((p) => p.part === part && p.rarity === 8).sort((a, b) => b.defense.max - a.defense.max)[0].id;
      }
      const base = input(kind, { fixed });
      const r = rankWeapons(base, solve);
      expect(r.entries.length).toBe(5);
      expect(r.dominated).toBeGreaterThan(0);
      const ds = r.entries.map((e) => e.hit!.damage!);
      expect([...ds].sort((a, b) => b - a)).toEqual(ds);
      for (const e of r.entries) {
        const h = e.hit!;
        expect(h.build.weaponId).toBe(e.weaponId);
        expect(checkHit({ ...base, weaponId: e.weaponId }, h)).toEqual([]);
        for (const part of ["head", "chest", "arms"] as const) expect(h.build.armor[part]!.pieceId).toBe(fixed[part]);
        const res = damageOfSummary(ix, summarize(h.build, ix), e.stats, settings);
        expect(h.damage).toBeCloseTo(res.hit, 9);
        expect(h.damage).toBeCloseTo(byHand(e.stats, settings, res), 9);
        expect(h.damage!).toBeLessThanOrEqual(e.bound + 1e-9);
      }
    }, 120_000);
  }

  it("1등은 그 무기 하나로 따로 찾은 최선과 같거나 낫고, 원하는 스킬의 비용을 알려 줌", () => {
    const base = input("long-sword", { required: [{ skillId: sid("귀마개"), level: 3 }] });
    const r = rankWeapons(base, solve);
    const first = r.entries[0];
    expect(first.estimated).toBeFalsy();
    const own = alone(first, base);
    expect(first.hit!.damage!).toBeGreaterThanOrEqual(own.damage! * 0.998);
    expect(checkHit({ ...base, weaponId: first.weaponId }, first.hit!)).toEqual([]);
    expect(r.topWithoutRequired).toBeDefined();
    expect(r.topWithoutRequired!).toBeGreaterThanOrEqual(first.hit!.damage! * 0.998);
    // 상한이 1등 대미지보다 낮은 무기는 순위에 없다
    expect(r.entries.every((e) => e.bound >= r.entries.at(-1)!.hit!.damage! - 1e-9)).toBe(true);
    for (const part of ARMOR_PARTS) expect(first.hit!.build.armor[part]).toBeDefined();
  }, 300_000);

  it("수치를 넣은 아티아 무기도 순위에 들어간다", () => {
    const art = { ...newArtian(wid("아티아 대검 (R8)")), attack: 400, affinity: 30 };
    const r = rankWeapons(input("great-sword", {}, [art]), solve);
    expect(r.entries[0].artianUid).toBe(art.uid);
    expect(r.entries[0].hit!.build.artianUid).toBe(art.uid);
  }, 300_000);

  it("활·보우건은 아직 계산하지 않는다", () => {
    expect(rankWeapons(input("bow"), solve).problem).toBeDefined();
  });

  it("상한은 어떤 레벨 조합보다 크거나 같다", () => {
    const w = weaponStats(ix.weapon.get(wid("아티아 대검 (R8)"))!, { attack: 250, affinity: 5, element: null });
    const plainBuild = search({ ix, weaponId: wid("아티아 대검 (R8)"), talismans, transcended: [], required: [], includeCrafted: false, limit: 1, damage: { weapon: w, settings } }, solve).hits[0];
    expect(damageBound(ix, w, settings)).toBeGreaterThanOrEqual(plainBuild.damage!);
  }, 60_000);
});
