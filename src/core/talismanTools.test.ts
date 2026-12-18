import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { GameData } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import { makeIndex } from "./build.ts";
import { loadSolver } from "./highs.ts";
import type { SearchInput, Solver } from "./search.ts";
import { checkHit, neededTalismans, search } from "./search.ts";
import { makePoolIndex, maxTalismanLevel, possibleRarities, rarityForRequirement } from "./talismanPool.ts";
import { dominatedTalismans, judgeTalisman, rankTalismans } from "./talismanTools.ts";

const data = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8"),
) as GameData;
const ix = makeIndex(data);
const px = makePoolIndex(data.talismanPool);
const sid = (ko: string) => data.skills.find((x) => x.name.ko === ko)!.id;
const R8_GS = data.weapons.find((w) => w.name.ko === "아티아 대검 (R8)")!.id;

let solve: Solver;
beforeAll(async () => {
  solve = await loadSolver();
});

const tal = (rarity: number, skills: Record<string, number>, slots: string): OwnedTalisman => ({
  rarity,
  skills: Object.entries(skills).map(([n, level]) => ({ skillId: sid(n), level })),
  slots: slots ? slots.split(",").map((s) => ({ kind: s[0] === "w" ? "weapon" : "armor", size: Number(s.slice(1)) })) : [],
  favorite: false,
});

describe("감정 호석 생성표", () => {
  it("레어도 5~8 틀이 있고 슬롯 모양이 레어도와 맞다", () => {
    const rarities = new Set(data.talismanPool.templates.map((t) => t.rarity));
    expect([...rarities].sort()).toEqual([5, 6, 7, 8]);
    // 무기 슬롯은 R8 에만
    for (const t of data.talismanPool.templates) expect(t.slots.some((s) => s.kind === "weapon")).toBe(t.rarity === 8);
  });

  it("틀대로 만든 호석은 나올 수 있고, 스킬 4개짜리는 없다", () => {
    const t = data.talismanPool.templates.find((x) => x.rarity === 8 && x.groups.every((g) => g !== 0))!;
    const skills: { skillId: number; level: number }[] = [];
    for (const g of t.groups) {
      const s = data.talismanPool.groups.find((x) => x.id === g)!.skills.find((x) => !skills.some((y) => y.skillId === x.skillId))!;
      skills.push(s);
    }
    expect(possibleRarities(px, { skills, slots: t.slots })).toContain(8);
    expect(possibleRarities(px, { skills: [...skills, { skillId: sid("공격"), level: 1 }], slots: t.slots })).toEqual([]);
    // 슬롯이 틀과 다르면 안 됨
    expect(possibleRarities(px, { skills, slots: [{ kind: "armor", size: 3 }, { kind: "armor", size: 3 }] })).toEqual([]);
  });

  it("요구 조건(이상)으로 찾을 때는 더 센 호석도 센다", () => {
    expect(maxTalismanLevel(px, sid("공격"))).toBeGreaterThan(0);
    const r = rarityForRequirement(px, [{ skillId: sid("공격"), level: 1 }], [{ kind: "weapon", size: 1 }]);
    expect(r.map((x) => x.rarity)).toEqual([8]);
  });
});

describe("호석 정리", () => {
  it("밀리는 호석과 중복을 찾고, 중복은 즐겨찾기를 남긴다", () => {
    const list = [
      tal(7, { 공격: 1 }, "a1"),
      tal(8, { 공격: 2, 간파: 1 }, "w1,a1"),
      tal(7, { 간파: 2 }, "a2"),
      { ...tal(7, { 간파: 2 }, "a2"), favorite: true },
      tal(6, { 도전자: 1 }, "a1"),
    ];
    const d = dominatedTalismans(list);
    expect(d.map((x) => x.index).sort()).toEqual([0, 2]);
    expect(d.find((x) => x.index === 0)!.by).toBe(1);
    expect(d.find((x) => x.index === 2)).toMatchObject({ by: 3, duplicate: true });
  });
});

describe("순위·판정·필요 호석", () => {
  const owned = [
    tal(7, { 공격: 2 }, "a1"),
    tal(6, { 간파: 1 }, "a1,a1"),
    tal(5, { "불 내성": 3 }, ""),
    tal(8, { 공격: 3, 간파: 2 }, "w1,a1"),
  ];
  const input = (required: Record<string, number>, talismans = owned): SearchInput => ({
    ix,
    weaponId: R8_GS,
    talismans,
    transcended: [],
    required: Object.entries(required).map(([n, level]) => ({ skillId: sid(n), level })),
    includeCrafted: false,
  });

  it("호석마다 꽂았을 때 결과로 순위를 매긴다", () => {
    const inp = input({ 공격: 5, 간파: 4, 도전자: 3 });
    const r = rankTalismans(inp, solve);
    expect(r.irrelevant).toBe(1); // 불 내성 호석
    expect(r.entries[0].indices).toEqual([3]);
    for (const e of r.entries) {
      const alone = search({ ...inp, talismans: [owned[e.indices[0]]], limit: 1 }, solve);
      expect(e.outcome.ok).toBe(alone.status === "ok");
      if (e.outcome.ok) expect(e.outcome.spareSlots).toBe(alone.hits[0].spareSlots);
    }
    for (let i = 1; i < r.entries.length; i++) {
      const [a, b] = [r.entries[i - 1].outcome, r.entries[i].outcome];
      expect(a.ok || !b.ok).toBe(true);
      if (a.ok && b.ok) expect(a.spareSlots).toBeGreaterThanOrEqual(b.spareSlots);
    }
  });

  it("새 호석이 지금 최선보다 나은지 판정한다", () => {
    const inp = input({ 공격: 5, 간파: 4, 도전자: 3 }, owned.slice(0, 3));
    expect(judgeTalisman(inp, owned[3], solve).verdict).toBe("better");
    expect(judgeTalisman(input({ 공격: 5, 간파: 4, 도전자: 3 }), owned[2], solve).verdict).toBe("worse");
  });

  it("필요 호석: 제시한 호석이면 실제로 완성되고, 생성표에서 나올 수 있다", () => {
    // 대검은 집중 3 이 자동으로 들어가서(무기종 규칙) 슈퍼회심까지 넣으면 어떤 호석으로도 안 됨
    const inp = input({ 공격: 5, 간파: 5, "약점 특효": 5, 도전자: 5 }, []);
    expect(search(inp, solve).status).toBe("infeasible");
    const out = neededTalismans(inp, px, solve);
    expect(out.noTalismanNeeded).toBe(false);
    expect(out.options.length).toBeGreaterThan(0);
    for (const o of out.options) {
      expect(o.rarities.length).toBeGreaterThan(0);
      expect(checkHit(inp, o.hit)).toEqual([]);
      const t: OwnedTalisman = { rarity: o.rarities[0].rarity, skills: o.skills, slots: o.slots, favorite: false };
      expect(search({ ...inp, talismans: [t], limit: 1 }, solve).status).toBe("ok");
    }
    // 서로 대신할 수 있는 요구는 겹쳐 나오지 않는다
    for (const a of out.options)
      for (const b of out.options) {
        if (a === b) continue;
        const covers = b.skills.every((s) => a.skills.some((x) => x.skillId === s.skillId && x.level >= s.level));
        const slotsOk = a.slots.length >= b.slots.length;
        expect(covers && slotsOk && JSON.stringify(a.slots) === JSON.stringify(b.slots)).toBe(false);
      }
  });

  it("호석 없이도 되면 그렇게 알려준다", () => {
    const out = neededTalismans(input({ 공격: 1 }, []), px, solve);
    expect(out.noTalismanNeeded).toBe(true);
    expect(out.options).toEqual([]);
  });
});
