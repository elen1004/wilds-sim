import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { GameData } from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import { makeIndex, summarize } from "./build.ts";
import { loadSolver } from "./highs.ts";
import type { SearchInput, Solver } from "./search.ts";
import { checkHit, extraSkills, pruneDominated, search } from "./search.ts";

const data = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8"),
) as GameData;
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
  { rarity: 7, skills: [{ skillId: sid("공격"), level: 2 }], slots: [{ kind: "weapon", size: 1 }, { kind: "armor", size: 2 }], favorite: false },
  { rarity: 6, skills: [{ skillId: sid("간파"), level: 1 }], slots: [{ kind: "armor", size: 1 }], favorite: false },
];

let solve: Solver;
beforeAll(async () => {
  solve = await loadSolver();
});

const base = (over: Partial<SearchInput>): SearchInput => ({
  ix,
  weaponId: wid("아티아 대검 (R8)"),
  talismans,
  transcended: [],
  required: [],
  includeCrafted: false,
  ...over,
});

const req = (o: Record<string, number>) => Object.entries(o).map(([n, level]) => ({ skillId: sid(n), level }));

describe("탐색", () => {
  it("조건을 만족하는 빌드를 찾고, 빌더 계산으로도 맞는다", () => {
    const input = base({ required: req({ 공격: 5, 간파: 4, 도전자: 3 }) });
    const out = search(input, solve);
    expect(out.status).toBe("ok");
    expect(out.hits.length).toBeGreaterThan(1);
    for (const hit of out.hits) {
      expect(checkHit(input, hit)).toEqual([]);
      // 남는 슬롯은 실제 빈 슬롯과 같다
      const empty = summarize(hit.build, ix).slots.filter((s) => s.decorationId === null);
      expect(hit.spareSlots).toBe(empty.reduce((a, s) => a + s.size, 0));
    }
    // 방어구 조합이 서로 다르다
    const keys = out.hits.map((h) => ARMOR_PARTS.map((p) => h.build.armor[p]!.pieceId).join(","));
    expect(new Set(keys).size).toBe(keys.length);
    // 남는 슬롯이 많은 순
    for (let i = 1; i < out.hits.length; i++) expect(out.hits[i - 1].spareSlots).toBeGreaterThanOrEqual(out.hits[i].spareSlots);
  });

  it("불가능한 조건은 infeasible", () => {
    const input = base({ required: req({ 공격: 5, 간파: 5, "약점 특효": 5, 슈퍼회심: 5, 도전자: 5, "가드 성능": 5, "회피 성능": 5, 귀마개: 5 }) });
    expect(search(input, solve).status).toBe("infeasible");
  });

  it("고마 아티아 무기의 시리즈 스킬이 1부위로 센다", () => {
    const set = sid("거극룡의 묵시록");
    const withWeapon = base({ weaponId: wid("파멸의 키리에베르도"), weaponBonus: { set, group: null }, required: [{ skillId: set, level: 2 }] });
    const out = search(withWeapon, solve);
    expect(out.status).toBe("ok");
    const hit = out.hits[0];
    expect(checkHit(withWeapon, hit)).toEqual([]);
    const bonus = summarize(hit.build, ix).bonuses.find((b) => b.skillId === set)!;
    expect(bonus.contributors.some((c) => c.startsWith("무기"))).toBe(true);
  });

  it("고정한 부위·제외한 방어구를 지킨다", () => {
    const first = search(base({ required: req({ 공격: 5 }) }), solve).hits[0];
    const head = first.build.armor.head!.pieceId;
    const anyChest = data.armor.find((p) => p.part === "chest" && p.rarity === 8)!.id;
    const out = search(base({ required: req({ 공격: 5 }), fixed: { chest: anyChest }, excluded: [head] }), solve);
    for (const hit of out.hits) {
      expect(hit.build.armor.chest!.pieceId).toBe(anyChest);
      expect(hit.build.armor.head!.pieceId).not.toBe(head);
    }
  });

  it("한계돌파 방어구는 늘어난 슬롯으로 센다", () => {
    const piece = data.armor.find((p) => p.transcendSlots && p.transcendSlots.reduce((a, b) => a + b, 0) > p.slots.reduce((a, b) => a + b, 0))!;
    const fixed = { [piece.part]: piece.id };
    const plain = search(base({ fixed }), solve).hits[0];
    const up = search(base({ fixed, transcended: [piece.id] }), solve).hits[0];
    expect(up.build.armor[piece.part]!.transcended).toBe(true);
    expect(up.spareSlots).toBeGreaterThan(plain.spareSlots);
  });
});

describe("추가 가능한 스킬", () => {
  it("알려준 최고 레벨은 실제로 되고, 한 단계 더는 안 된다", () => {
    const input = base({ required: req({ 공격: 5, 간파: 3 }) });
    const found = extraSkills(input, solve);
    expect(found.find((f) => f.skillId === sid("공격"))).toBeUndefined();
    const crit = found.find((f) => f.skillId === sid("간파"));
    expect(crit && crit.current === 3 && crit.best > 3).toBe(true);
    for (const name of ["간파", "도전자", "회피 성능"]) {
      const f = found.find((x) => x.skillId === sid(name))!;
      const others = input.required.filter((r) => r.skillId !== f.skillId);
      expect(search({ ...input, required: [...others, { skillId: f.skillId, level: f.best }], limit: 1 }, solve).status).toBe("ok");
      if (f.best < ix.skill.get(f.skillId)!.maxLevel) {
        expect(search({ ...input, required: [...others, { skillId: f.skillId, level: f.best + 1 }], limit: 1 }, solve).status).toBe("infeasible");
      }
    }
  });
});

describe("불가능할 때 낮출 레벨", () => {
  it("고른 스킬마다 다른 조건을 지킨 채 낼 수 있는 레벨을 알려준다", () => {
    const input = base({ talismans: [], required: req({ 공격: 5, 간파: 5, 도전자: 5 }) });
    expect(search(input, solve).status).toBe("infeasible");
    const found = extraSkills(input, solve);
    const lower = found.filter((f) => f.best < f.current);
    expect(lower.length).toBeGreaterThan(0);
    // 다른 스킬 추천은 없다 (조건 전체가 불가능하므로)
    expect(found.every((f) => f.current > 0)).toBe(true);
    for (const f of lower) {
      const others = input.required.filter((r) => r.skillId !== f.skillId);
      const fixed = f.best > 0 ? [...others, { skillId: f.skillId, level: f.best }] : others;
      expect(search({ ...input, required: fixed, limit: 1 }, solve).status).toBe("ok");
    }
  });
});

describe("지배 후보 제거", () => {
  const c = (contrib: number[], slots: number[], defense = 0) => ({ name: "", contrib, armorSlots: slots, weaponSlots: [], defense });
  it("모든 면에서 같거나 낮은 것만 뺀다", () => {
    const list = [c([1, 0], [3, 1]), c([1, 0], [2, 1]), c([0, 1], [1]), c([1, 0], [3, 1])];
    const kept = pruneDominated(list);
    expect(kept).toEqual([list[0], list[2]]);
  });
});
