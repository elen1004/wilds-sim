import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { GameData } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import type { BuildSummary } from "./build.ts";
import { makeIndex, summarize } from "./build.ts";
import { defaultDamageSettings, weaponStats } from "./damage.ts";
import { loadSolver } from "./highs.ts";
import { resistOfSummary, resistScore, resistSkills } from "./resist.ts";
import type { SearchInput, Solver } from "./search.ts";
import { checkHit, resistTradeoff, search } from "./search.ts";
import { rankTalismans } from "./talismanTools.ts";

const data = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8")) as GameData;
const ix = makeIndex(data);
const sid = (ko: string) => data.skills.find((x) => x.name.ko === ko)!.id;
const wid = (ko: string) => data.weapons.find((x) => x.name.ko === ko)!.id;

describe("속성 내성 계산", () => {
  it("내성 스킬·방어 스킬 수치가 게임 데이터에서 온다", () => {
    const rs = resistSkills(ix);
    expect(rs.get(sid("불 내성"))).toEqual({ fire: [6, 12, 20] });
    const def = rs.get(sid("방어"))!;
    expect(def.dragon).toEqual([0, 0, 0, 3, 3, 5, 5]);
    expect(def.fire).toEqual(def.water);
  });

  it("방어구 기본 내성 + 스킬", () => {
    const summary = {
      resistances: { fire: 4, water: -2, thunder: 0, ice: 1, dragon: 3 },
      skills: [
        { skillId: sid("불 내성"), level: 3 },
        { skillId: sid("방어"), level: 4 },
        { skillId: sid("공격"), level: 5 },
      ],
    } as unknown as BuildSummary;
    const r = resistOfSummary(ix, summary);
    expect(r.total).toEqual({ fire: 27, water: 1, thunder: 3, ice: 4, dragon: 6 });
    expect(r.fromSkills.fire).toBe(23);
    expect(resistScore(r.total, ["fire", "dragon"])).toBe(33);
  });
});

describe("속성 내성 탐색", () => {
  let solve: Solver;
  beforeAll(async () => {
    solve = await loadSolver();
  });

  // 감정 호석 생성표에 있는 조합
  const talismans: OwnedTalisman[] = [
    { rarity: 8, favorite: false, skills: [{ skillId: sid("공격"), level: 2 }, { skillId: sid("간파"), level: 1 }, { skillId: sid("도전자"), level: 1 }], slots: [{ kind: "weapon", size: 1 }] },
    { rarity: 6, favorite: false, skills: [{ skillId: sid("공격"), level: 1 }, { skillId: sid("간파"), level: 1 }, { skillId: sid("불 내성"), level: 3 }], slots: [{ kind: "armor", size: 1 }] },
  ];
  const weaponId = wid("아티아 대검 (R8)");
  const weapon = weaponStats(ix.weapon.get(weaponId)!, { attack: 250, affinity: 5, element: null });
  const input = (over: Partial<SearchInput> = {}): SearchInput => ({
    ix,
    weaponId,
    talismans,
    transcended: [],
    required: [{ skillId: sid("귀마개"), level: 2 }],
    limit: 3,
    ...over,
  });
  const fireOf = (h: { build: Parameters<typeof summarize>[0] }) => resistOfSummary(ix, summarize(h.build, ix)).total.fire;

  it("내성 최대: 조건을 지키고, 슬롯 목표·대미지 목표 빌드보다 내성이 크거나 같다", () => {
    const out = search(input({ resist: { elements: ["fire"] } }), solve);
    expect(out.status).toBe("ok");
    for (const h of out.hits) {
      expect(checkHit(input(), h)).toEqual([]);
      expect(h.resist).toBe(fireOf(h));
    }
    expect(out.hits[0].resist).toBeGreaterThan(20);
    const slotBest = search(input({ limit: 1 }), solve).hits[0];
    expect(out.hits[0].resist!).toBeGreaterThanOrEqual(fireOf(slotBest));
    // 불 내성 스킬은 최대(Lv3)까지 쓴다
    const lv = summarize(out.hits[0].build, ix).skills.find((s) => s.skillId === sid("불 내성"))?.level;
    expect(lv).toBe(3);
  });

  it("여러 속성은 합을 최대화", () => {
    const one = search(input({ resist: { elements: ["fire"] }, limit: 1 }), solve).hits[0];
    const two = search(input({ resist: { elements: ["fire", "dragon"] }, limit: 1 }), solve).hits[0];
    const r = resistOfSummary(ix, summarize(two.build, ix)).total;
    expect(two.resist).toBe(r.fire + r.dragon);
    expect(two.resist!).toBeGreaterThanOrEqual(one.resist! + resistOfSummary(ix, summarize(one.build, ix)).total.dragon);
  });

  it("대미지 목표 + 내성 하한: 하한을 지키고, 대미지는 하한 없을 때 이하", () => {
    const damage = { weapon, settings: defaultDamageSettings() };
    const free = search(input({ damage, resist: { elements: ["fire"] }, limit: 1 }), solve).hits[0];
    const min = free.resist! + 15;
    const bound = search(input({ damage, resist: { elements: ["fire"], min }, limit: 2 }), solve);
    expect(bound.status).toBe("ok");
    for (const h of bound.hits) {
      expect(h.resist!).toBeGreaterThanOrEqual(min);
      expect(checkHit(input(), h)).toEqual([]);
    }
    expect(bound.hits[0].damage!).toBeLessThanOrEqual(free.damage! * 1.002);
  }, 60_000);

  it("내성 ↔ 대미지: 내성이 오를수록 대미지는 같거나 줄고, 끝은 내성 최대", () => {
    const pts = resistTradeoff(input({ damage: { weapon, settings: defaultDamageSettings() }, resist: { elements: ["fire"] } }), solve, 3);
    expect(pts.length).toBeGreaterThan(1);
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i].hit.resist!).toBeGreaterThan(pts[i - 1].hit.resist!);
      expect(pts[i].hit.damage!).toBeLessThanOrEqual(pts[0].hit.damage! * 1.002);
    }
    const most = search(input({ resist: { elements: ["fire"] }, limit: 1 }), solve).hits[0];
    expect(pts.at(-1)!.hit.resist).toBe(most.resist);
  }, 60_000);

  it("호석 순위(내성 목표) 1위 = 모든 호석으로 찾은 최선", () => {
    const r = rankTalismans(input({ resist: { elements: ["fire"] } }), solve);
    const best = search(input({ resist: { elements: ["fire"] }, includeCrafted: false, limit: 1 }), solve).hits[0];
    expect(r.entries[0].outcome.resist).toBe(best.resist);
    expect(r.entries[0].outcome.spareSlots).toBe(best.spareSlots);
  });
});
