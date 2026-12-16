import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ArmorPart, ArmorSet, GameData } from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import { emptyBuild, makeIndex, summarize } from "./build.ts";
import type { Build } from "./build.ts";

// 실제 앱 데이터로 검사한다 (npm run data:build 로 만든 파일)
const data = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8"),
) as GameData;
const ix = makeIndex(data);

const skillByName = (ko: string) => {
  const s = data.skills.find((x) => x.name.ko === ko);
  if (!s) throw new Error(`스킬 ${ko} 없음`);
  return s;
};
const piecesOf = (set: ArmorSet) => set.pieceIds.map((id) => ix.armor.get(id)!);
const fullSetWith = (kind: "setBonus" | "groupBonus") =>
  data.armorSets.find((s) => s[kind] && piecesOf(s).length === 5 && new Set(piecesOf(s).map((p) => p.part)).size === 5)!;

function wear(build: Build, set: ArmorSet, parts: readonly ArmorPart[]): Build {
  for (const p of piecesOf(set)) {
    if (parts.includes(p.part)) build.armor[p.part] = { pieceId: p.id, transcended: false, decorations: [] };
  }
  return build;
}

describe("summarize", () => {
  it("빈 장비는 스킬이 없다", () => {
    const s = summarize(emptyBuild(), ix);
    expect(s.skills).toEqual([]);
    expect(s.bonuses).toEqual([]);
    expect(s.problems).toEqual([]);
  });

  it("시리즈 스킬은 2/4부위에서 단계가 오른다", () => {
    const set = fullSetWith("setBonus");
    const rule = set.setBonus!;
    const two = summarize(wear(emptyBuild(), set, ["head", "chest"]), ix);
    const b2 = two.bonuses.find((b) => b.skillId === rule.skillId)!;
    expect(b2.pieces).toBe(2);
    expect(b2.level).toBe(rule.thresholds[0].pieces <= 2 ? rule.thresholds[0].level : 0);

    const four = summarize(wear(emptyBuild(), set, ["head", "chest", "arms", "waist"]), ix);
    const b4 = four.bonuses.find((b) => b.skillId === rule.skillId)!;
    expect(b4.pieces).toBe(4);
    expect(b4.level).toBe(Math.max(...rule.thresholds.filter((t) => t.pieces <= 4).map((t) => t.level)));
  });

  it("같은 시리즈 스킬을 가진 다른 세트(α/β 등)도 함께 센다", () => {
    const shared = data.armorSets.filter((s) => s.setBonus);
    const bySkill = new Map<number, ArmorSet[]>();
    for (const s of shared) bySkill.set(s.setBonus!.skillId, [...(bySkill.get(s.setBonus!.skillId) ?? []), s]);
    const [skillId, sets] = [...bySkill].find(([, list]) => list.length >= 2)!;
    const [a, b] = sets;
    const build = emptyBuild();
    const pa = piecesOf(a).find((p) => p.part === "head")!;
    const pb = piecesOf(b).find((p) => p.part === "chest")!;
    build.armor.head = { pieceId: pa.id, transcended: false, decorations: [] };
    build.armor.chest = { pieceId: pb.id, transcended: false, decorations: [] };
    const bonus = summarize(build, ix).bonuses.find((x) => x.skillId === skillId)!;
    expect(bonus.pieces).toBe(2);
    expect(bonus.level).toBeGreaterThan(0);
  });

  it("그룹 스킬은 3부위에서 발동한다", () => {
    const set = fullSetWith("groupBonus");
    const id = set.groupBonus!.skillId;
    const two = summarize(wear(emptyBuild(), set, ["head", "chest"]), ix).bonuses.find((b) => b.skillId === id)!;
    expect(two.level).toBe(0);
    expect(two.nextAt).toBe(3);
    const three = summarize(wear(emptyBuild(), set, ["head", "chest", "arms"]), ix).bonuses.find((b) => b.skillId === id)!;
    expect(three.level).toBe(1);
  });

  it("스킬 레벨은 최대치에서 멈추고 합계는 따로 보여준다", () => {
    // 공격은 와일즈에서 무기 스킬 → 무기 장식주로 채운다
    const skill = skillByName("공격");
    expect(skill.kind).toBe("weapon");
    const deco = data.decorations.find((d) => d.kind === "weapon" && d.skills.length === 1 && d.skills[0].skillId === skill.id)!;
    const weapon = data.weapons.find((w) => w.slots.filter((n) => n >= deco.slot).length >= 2)!;
    const build = emptyBuild();
    build.weaponId = weapon.id;
    build.weaponDecorations = weapon.slots.map((n) => (n >= deco.slot ? deco.id : null));
    build.talisman = { kind: "owned", talisman: { rarity: 8, skills: [{ skillId: skill.id, level: skill.maxLevel }], slots: [], favorite: false }, decorations: [] };
    const total = summarize(build, ix).skills.find((s) => s.skillId === skill.id)!;
    expect(total.points).toBeGreaterThan(skill.maxLevel);
    expect(total.level).toBe(skill.maxLevel);
  });

  it("장식주는 종류와 크기가 맞아야 들어간다", () => {
    const big = data.decorations.find((d) => d.kind === "armor" && d.slot === 3)!;
    const weaponDeco = data.decorations.find((d) => d.kind === "weapon")!;
    const host = data.armor.find((a) => a.slots.length === 1 && a.slots[0] === 1)!;
    const build = emptyBuild();
    build.armor[host.part] = { pieceId: host.id, transcended: false, decorations: [big.id] };
    expect(summarize(build, ix).problems.join()).toContain("안 들어감");
    build.armor[host.part] = { pieceId: host.id, transcended: false, decorations: [weaponDeco.id] };
    expect(summarize(build, ix).problems.join()).toContain("방어구 슬롯에 못 넣음");
  });

  it("한계돌파하면 늘어난 슬롯에 장식주를 더 넣을 수 있다", () => {
    const piece = data.armor.find((a) => a.rarity === 6 && a.slots.join() === "2,1,1")!; // → [3,2,1]
    const deco3 = data.decorations.find((d) => d.kind === "armor" && d.slot === 3)!;
    const build = emptyBuild();
    build.armor[piece.part] = { pieceId: piece.id, transcended: false, decorations: [deco3.id] };
    expect(summarize(build, ix).problems).not.toEqual([]);
    build.armor[piece.part] = { pieceId: piece.id, transcended: true, decorations: [deco3.id] };
    const s = summarize(build, ix);
    expect(s.problems).toEqual([]);
    expect(s.slots.map((x) => x.size)).toEqual([3, 2, 1]);
  });

  it("감정 호석의 무기 슬롯에는 무기 장식주만 들어간다", () => {
    const wDeco = data.decorations.find((d) => d.kind === "weapon" && d.slot === 1)!;
    const aDeco = data.decorations.find((d) => d.kind === "armor" && d.slot === 1)!;
    const build = emptyBuild();
    build.talisman = {
      kind: "owned",
      talisman: { rarity: 8, skills: [], slots: [{ kind: "weapon", size: 1 }, { kind: "armor", size: 1 }], favorite: false },
      decorations: [wDeco.id, aDeco.id],
    };
    expect(summarize(build, ix).problems).toEqual([]);
    build.talisman.decorations = [aDeco.id, wDeco.id];
    expect(summarize(build, ix).problems.length).toBe(2);
  });

  it("고마 아티아 무기의 시리즈·그룹 스킬은 1부위로 센다", () => {
    const gogma = data.weapons.find((w) => w.gogmaArtian)!;
    const set = fullSetWith("setBonus");
    const rule = set.setBonus!;
    const build = wear(emptyBuild(), set, ["head"]);
    build.weaponId = gogma.id;
    build.weaponBonus = { set: rule.skillId, group: null };
    const b = summarize(build, ix).bonuses.find((x) => x.skillId === rule.skillId)!;
    expect(b.pieces).toBe(2);
    expect(b.contributors[0]).toContain("무기");

    // 일반 무기에는 붙지 않는다
    build.weaponId = data.weapons.find((w) => !w.gogmaArtian)!.id;
    expect(summarize(build, ix).problems.join()).toContain("고마 아티아 무기가 아니");
  });

  it("방어력·내성은 부위 합계", () => {
    const set = fullSetWith("setBonus");
    const build = wear(emptyBuild(), set, ARMOR_PARTS);
    const s = summarize(build, ix);
    expect(s.defense.base).toBe(piecesOf(set).reduce((n, p) => n + p.defense.base, 0));
    expect(s.resistances.fire).toBe(piecesOf(set).reduce((n, p) => n + p.resistances.fire, 0));
  });
});
