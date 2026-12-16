// 감정 호석 생성표로 "이런 호석이 나올 수 있나"를 판정한다.

import type { SkillLevel, TalismanPool } from "../data/schema.ts";
import type { SlotKind } from "../data/talismans.ts";

type Slot = { kind: SlotKind; size: number };
type Template = TalismanPool["templates"][number];

export type PoolIndex = {
  pool: TalismanPool;
  /** 묶음 번호 → (스킬 id → 그 묶음에서 나오는 레벨들) */
  groups: Map<number, Map<number, number[]>>;
};

export function makePoolIndex(pool: TalismanPool): PoolIndex {
  const groups = new Map<number, Map<number, number[]>>();
  for (const g of pool.groups) {
    const m = new Map<number, number[]>();
    for (const s of g.skills) m.set(s.skillId, [...(m.get(s.skillId) ?? []), s.level].sort((a, b) => a - b));
    groups.set(g.id, m);
  }
  return { pool, groups };
}

const slotKey = (slots: Slot[]) =>
  [...slots]
    .sort((a, b) => (a.kind === b.kind ? b.size - a.size : a.kind === "weapon" ? -1 : 1))
    .map((s) => `${s.kind[0]}${s.size}`)
    .join(",");

/**
 * 스킬들을 틀의 서로 다른 자리에 하나씩 놓을 수 있는지.
 * fits(묶음 번호, 스킬) 가 그 자리에 놓일 수 있는지 판정. exact 면 남는 자리는 모두 "스킬 없음"(0)이어야 한다.
 */
function assignable(t: Template, skills: SkillLevel[], fits: (group: number, s: SkillLevel) => boolean, exact: boolean): boolean {
  const used = new Array<boolean>(t.groups.length).fill(false);
  const place = (i: number): boolean => {
    if (i === skills.length) return !exact || t.groups.every((g, p) => used[p] || g === 0);
    for (let p = 0; p < t.groups.length; p++) {
      if (used[p] || t.groups[p] === 0 || !fits(t.groups[p], skills[i])) continue;
      used[p] = true;
      if (place(i + 1)) return true;
      used[p] = false;
    }
    return false;
  };
  return place(0);
}

/** 이 호석이 나올 수 있는 레어도들 (스킬·레벨·슬롯이 정확히 맞는 틀이 있는 레어도). 빈 배열 = 생성표에 없는 호석 */
export function possibleRarities(px: PoolIndex, talisman: { skills: SkillLevel[]; slots: Slot[] }): number[] {
  const key = slotKey(talisman.slots);
  const out = new Set<number>();
  for (const t of px.pool.templates) {
    if (out.has(t.rarity) || slotKey(t.slots) !== key) continue;
    const ok = assignable(t, talisman.skills, (g, s) => px.groups.get(g)?.get(s.skillId)?.includes(s.level) ?? false, true);
    if (ok) out.add(t.rarity);
  }
  return [...out].sort((a, b) => a - b);
}

/** 슬롯 a 가 b 를 다 담을 수 있는지 (종류별로 큰 것부터 짝지어 비교) */
export function slotsCover(a: Slot[], b: Slot[]): boolean {
  for (const kind of ["weapon", "armor"] as const) {
    const x = a.filter((s) => s.kind === kind).map((s) => s.size).sort((p, q) => q - p);
    const y = b.filter((s) => s.kind === kind).map((s) => s.size).sort((p, q) => q - p);
    if (x.length < y.length) return false;
    for (let i = 0; i < y.length; i++) if (x[i] < y[i]) return false;
  }
  return true;
}

/**
 * "스킬 각각 이 레벨 이상 + 이 슬롯 이상"인 호석이 나올 수 있는 레어도와, 그런 틀의 수.
 * 필요 호석 역탐색 결과를 파밍 목표로 보여줄 때 쓴다.
 */
export function rarityForRequirement(px: PoolIndex, skills: SkillLevel[], slots: Slot[]): { rarity: number; templates: number }[] {
  const count = new Map<number, number>();
  for (const t of px.pool.templates) {
    if (!slotsCover(t.slots, slots)) continue;
    const ok = assignable(t, skills, (g, s) => (px.groups.get(g)?.get(s.skillId) ?? []).some((lv) => lv >= s.level), false);
    if (ok) count.set(t.rarity, (count.get(t.rarity) ?? 0) + 1);
  }
  return [...count].sort((a, b) => a[0] - b[0]).map(([rarity, templates]) => ({ rarity, templates }));
}

/** 생성표에서 이 스킬이 호석에 붙을 수 있는 최고 레벨 (0 = 붙지 않음) */
export function maxTalismanLevel(px: PoolIndex, skillId: number): number {
  let best = 0;
  for (const g of px.groups.values()) for (const lv of g.get(skillId) ?? []) best = Math.max(best, lv);
  return best;
}
