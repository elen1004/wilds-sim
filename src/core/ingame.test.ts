// data/ingame-builds.json 에 적은 실제 게임 빌드와 계산 결과를 비교한다 (M1 완료 기준).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ArmorPart, GameData } from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import { emptyBuild, makeIndex, summarize } from "./build.ts";

type Recorded = {
  name: string;
  weapon?: string;
  weaponDecorations?: string[];
  /** 고마 아티아 무기의 시리즈·그룹 스킬 이름 */
  weaponBonus?: { set?: string; group?: string };
  armor?: Partial<Record<ArmorPart, { name: string; transcended?: boolean; decorations?: string[] }>>;
  talisman?:
    | { crafted: string }
    | { rarity: number; skills: Record<string, number>; slots?: string[]; decorations?: string[] };
  /** 스킬 이름 → 게임 화면의 발동 레벨 (시리즈·그룹 스킬 포함) */
  expect: Record<string, number>;
};

const root = join(import.meta.dirname, "..", "..");
const data = JSON.parse(readFileSync(join(root, "public", "data", "wilds-data.json"), "utf8")) as GameData;
const ix = makeIndex(data);
const recorded = (JSON.parse(readFileSync(join(root, "data", "ingame-builds.json"), "utf8")) as { builds: Recorded[] }).builds;

// "공격주Ⅲ", "공격주Ⅲ【3】", "공격주Ⅲ[3]" 모두 받는다
const norm = (s: string) => s.replace(/[[【]\d[\]】]$/, "").replace(/\s+/g, "").toLowerCase();
function find<T extends { name: { ko: string; en: string } }>(list: T[], name: string, what: string): T {
  const hit = list.find((x) => norm(x.name.ko) === norm(name) || norm(x.name.en) === norm(name));
  if (!hit) throw new Error(`${what} "${name}" 을(를) 데이터에서 찾지 못함`);
  return hit;
}

function toBuild(r: Recorded) {
  const b = emptyBuild();
  if (r.weapon) b.weaponId = find(data.weapons, r.weapon, "무기").id;
  b.weaponDecorations = (r.weaponDecorations ?? []).map((n) => find(data.decorations, n, "장식주").id);
  if (r.weaponBonus) {
    const id = (n?: string) => (n ? find(data.skills, n, "스킬").id : null);
    b.weaponBonus = { set: id(r.weaponBonus.set), group: id(r.weaponBonus.group) };
  }
  for (const part of ARMOR_PARTS) {
    const a = r.armor?.[part];
    if (!a) continue;
    const piece = find(data.armor.filter((p) => p.part === part), a.name, "방어구");
    b.armor[part] = {
      pieceId: piece.id,
      transcended: a.transcended ?? false,
      decorations: (a.decorations ?? []).map((n) => find(data.decorations, n, "장식주").id),
    };
  }
  const t = r.talisman;
  if (t && "crafted" in t) b.talisman = { kind: "crafted", charmId: find(data.charms, t.crafted, "호석").id };
  else if (t) {
    b.talisman = {
      kind: "owned",
      talisman: {
        rarity: t.rarity,
        skills: Object.entries(t.skills).map(([n, level]) => ({ skillId: find(data.skills, n, "스킬").id, level })),
        slots: (t.slots ?? []).map((s) => ({ kind: s[0] === "W" ? ("weapon" as const) : ("armor" as const), size: Number(s.slice(1)) })),
        favorite: false,
      },
      decorations: (t.decorations ?? []).map((n) => find(data.decorations, n, "장식주").id),
    };
  }
  return b;
}

describe("게임 화면과 비교", () => {
  if (recorded.length === 0) it.skip("기록된 빌드가 아직 없음 (data/ingame-builds.json)", () => {});

  for (const r of recorded) {
    it(r.name, () => {
      const s = summarize(toBuild(r), ix);
      expect(s.problems).toEqual([]);
      const got: Record<string, number> = {};
      for (const x of s.skills) got[ix.skill.get(x.skillId)!.name.ko] = x.level;
      for (const x of s.bonuses) if (x.level > 0) got[ix.skill.get(x.skillId)!.name.ko] = x.level;
      const want = Object.fromEntries(Object.entries(r.expect).map(([n, lv]) => [find(data.skills, n, "스킬").name.ko, lv]));
      expect(got).toEqual(want);
    });
  }
});
