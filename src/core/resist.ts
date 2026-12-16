// 속성 내성 = 방어구 기본 내성 + 내성 스킬 (불 내성 Lv1 +6 / Lv2 +12 / Lv3 +20) + 방어 스킬 (Lv4~ 모든 속성 +3, Lv6~ +5).
// 수치는 게임 데이터 표(Skill.params)에서 읽는다. 조건부로만 오르는 것(파의룡의 수호·주인의 혼·속성 흡수)은 넣지 않는다.

import type { BuildSummary, GameIndex } from "./build.ts";

export const RES_KEYS = ["fire", "water", "thunder", "ice", "dragon"] as const;
export type ResKey = (typeof RES_KEYS)[number];
export const RES_KO: Record<ResKey, string> = { fire: "불", water: "물", thunder: "번개", ice: "얼음", dragon: "용" };
export type Resists = Record<ResKey, number>;

const ELEMENT_SKILL: Record<string, ResKey> = {
  HunterSkill_077: "fire",
  HunterSkill_078: "water",
  HunterSkill_079: "ice",
  HunterSkill_080: "thunder",
  HunterSkill_081: "dragon",
};
const DEFENSE_SKILL = "HunterSkill_067";

/** 내성을 올리는 스킬: skillId → 속성 → 레벨별 누적 내성 (index 0 = Lv1) */
export type ResistSkills = Map<number, Partial<Record<ResKey, number[]>>>;

const cache = new WeakMap<GameIndex, ResistSkills>();

export function resistSkills(ix: GameIndex): ResistSkills {
  const hit = cache.get(ix);
  if (hit) return hit;
  const out: ResistSkills = new Map();
  for (const s of ix.data.skills) {
    const p = s.params;
    if (!p) continue;
    if (ELEMENT_SKILL[p.key]) out.set(s.id, { [ELEMENT_SKILL[p.key]]: p.values.map((v) => v[0]) });
    else if (p.key === DEFENSE_SKILL) {
      const all = p.values.map((v) => v[2]);
      out.set(s.id, Object.fromEntries(RES_KEYS.map((k) => [k, all])));
    }
  }
  cache.set(ix, out);
  return out;
}

/** 빌드의 속성 내성 합계 (방어구 + 스킬) */
export function resistOfSummary(ix: GameIndex, summary: BuildSummary): { total: Resists; fromSkills: Resists } {
  const rs = resistSkills(ix);
  const fromSkills: Resists = { fire: 0, water: 0, thunder: 0, ice: 0, dragon: 0 };
  for (const s of summary.skills) {
    const table = rs.get(s.skillId);
    if (!table || s.level <= 0) continue;
    for (const k of RES_KEYS) fromSkills[k] += table[k]?.[s.level - 1] ?? 0;
  }
  const total = Object.fromEntries(RES_KEYS.map((k) => [k, summary.resistances[k] + fromSkills[k]])) as Resists;
  return { total, fromSkills };
}

/** 고른 속성들의 내성 합 */
export const resistScore = (r: Resists, elements: readonly ResKey[]) => elements.reduce((a, k) => a + r[k], 0);
