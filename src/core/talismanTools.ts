// M3.5 호석 기능: 정리(밀리는 호석), 목표 빌드별 순위, 새 호석 판정.
// 장식주가 무한이라 호석의 가치 = 스킬 + 슬롯. 목표 빌드에서는 "그 호석을 넣었을 때 남는 슬롯"으로 비교한다.

import type { OwnedTalisman } from "../data/talismans.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import type { SearchInput, Solver } from "./search.ts";
import { damageRelevantSkills, resistRelevantSkills, scoreOf, search, settleRules } from "./search.ts";
import { slotsCover } from "./talismanPool.ts";

// ---------------- 정리 ----------------

/** a 가 b 를 대신할 수 있는지: b 의 모든 스킬을 같거나 높은 레벨로 갖고, 슬롯도 다 담음 */
export function talismanCovers(a: OwnedTalisman, b: OwnedTalisman): boolean {
  return b.skills.every((s) => a.skills.some((x) => x.skillId === s.skillId && x.level >= s.level)) && slotsCover(a.slots, b.slots);
}

const sameTalisman = (a: OwnedTalisman, b: OwnedTalisman) => talismanCovers(a, b) && talismanCovers(b, a);

export type Dominated = {
  index: number;
  /** 이 호석을 대신할 수 있는 호석 (목록 순번) */
  by: number;
  /** 완전히 같은 호석이면 true */
  duplicate: boolean;
};

/**
 * 다른 호석에 완전히 밀리는 호석. 어떤 빌드에서도 대신 쓸 호석이 있으므로 팔아도 된다.
 * 완전히 같은 호석끼리는 즐겨찾기한 것, 그다음 앞의 것을 남긴다.
 */
export function dominatedTalismans(list: OwnedTalisman[]): Dominated[] {
  const keepFirst = (i: number, j: number) => (list[i].favorite !== list[j].favorite ? list[i].favorite : i < j);
  const out: Dominated[] = [];
  for (let i = 0; i < list.length; i++) {
    let found: Dominated | null = null;
    for (let j = 0; j < list.length && !found; j++) {
      if (i === j || !talismanCovers(list[j], list[i])) continue;
      const duplicate = sameTalisman(list[i], list[j]);
      if (duplicate && keepFirst(i, j)) continue;
      found = { index: i, by: j, duplicate };
    }
    if (found) out.push(found);
  }
  return out;
}

// ---------------- 목표 빌드별 순위 ----------------

/** damage: 대미지 목표일 때 1타 기대 대미지, resist: 내성 조건이 있을 때 고른 속성 내성 합 */
export type Outcome = { ok: boolean; spareSlots: number; defense: number; damage?: number; score?: number; resist?: number };

const FAILED: Outcome = { ok: false, spareSlots: 0, defense: 0 };

const outcomeOf = (input: SearchInput, solve: Solver): Outcome => {
  const out = search({ ...input, limit: 1 }, solve);
  const hit = out.hits[0];
  return hit
    ? {
        ok: true,
        spareSlots: hit.spareSlots,
        defense: hit.defense,
        ...(hit.damage !== undefined ? { damage: hit.damage, score: hit.score } : {}),
        ...(hit.resist !== undefined ? { resist: hit.resist } : {}),
      }
    : FAILED;
};

/** a 가 b 보다 나으면 양수. 대미지(속성 우선도 반영)는 0.01% 안쪽 차이는 같다고 본다 */
export function compareOutcome(a: Outcome, b: Outcome): number {
  if (a.ok !== b.ok) return a.ok ? 1 : -1;
  if (!a.ok) return 0;
  if (a.damage !== undefined && b.damage !== undefined) {
    const d = scoreOf(a) - scoreOf(b);
    if (Math.abs(d) > 1e-4 * Math.max(scoreOf(a), scoreOf(b))) return d;
  } else if (a.damage !== undefined || b.damage !== undefined) {
    // 대미지를 계산하지 못한(생략한) 쪽을 뒤로
    return a.damage !== undefined ? 1 : -1;
  }
  if (a.damage === undefined && a.resist !== undefined && b.resist !== undefined && a.resist !== b.resist) return a.resist - b.resist;
  return a.spareSlots - b.spareSlots || a.defense - b.defense;
}

export type RankEntry = {
  /** 같은 결과를 내는 호석들 (목록 순번). 이 목표에 관계있는 스킬·슬롯이 같은 것끼리 묶음 */
  indices: number[];
  outcome: Outcome;
  /** 대미지 목표: 상위 빌드의 방어구 안에서만 계산한 값이면 true (전체 탐색이 아님) */
  estimated?: boolean;
};

export type Ranking = {
  /** 감정 호석 없이 (제작 호석 포함 여부는 입력대로) */
  baseline: Outcome;
  entries: RankEntry[];
  /** 이 목표에 아무것도 보태지 않는 호석 수 (스킬 무관·슬롯 없음) */
  irrelevant: number;
  /** 대미지 목표: 다른 호석에 완전히 밀려서 계산을 건너뛴 호석 수 */
  skipped?: number;
};

/** 목표 빌드에서 보유 호석 하나하나를 꽂았을 때의 결과로 순위. onProgress(끝낸 수, 전체) */
export function rankTalismans(given: SearchInput, solve: Solver, onProgress?: (done: number, total: number) => void): Ranking {
  const input = settleRules(given, solve);
  if (input.damage) return rankByDamage(input, solve, onProgress);
  const relevant = new Set([...input.required.map((r) => r.skillId), ...resistRelevantSkills(input)]);
  const keyOf = (t: OwnedTalisman) =>
    JSON.stringify([
      t.skills.filter((s) => relevant.has(s.skillId)).map((s) => [s.skillId, s.level]).sort((a, b) => a[0] - b[0]),
      t.slots.map((s) => `${s.kind[0]}${s.size}`).sort(),
    ]);
  const groups = new Map<string, number[]>();
  let irrelevant = 0;
  input.talismans.forEach((t, i) => {
    if (!t.slots.length && !t.skills.some((s) => relevant.has(s.skillId))) {
      irrelevant++;
      return;
    }
    const k = keyOf(t);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });

  const baseline = outcomeOf({ ...input, talismans: [] }, solve);
  const classes = [...groups.values()];
  // 센 호석부터 풀어서, 대신할 수 있는 호석이 불가능이면 약한 쪽은 풀지 않고 불가능으로 둔다
  classes.sort((a, b) => strength(input.talismans[b[0]]) - strength(input.talismans[a[0]]));
  const entries: RankEntry[] = [];
  classes.forEach((indices, n) => {
    const t = input.talismans[indices[0]];
    const failedStronger = entries.some((e) => !e.outcome.ok && talismanCovers(input.talismans[e.indices[0]], t));
    const outcome = failedStronger ? { ok: false, spareSlots: 0, defense: 0 } : outcomeOf({ ...input, talismans: [t], includeCrafted: false }, solve);
    entries.push({ indices, outcome });
    onProgress?.(n + 1, classes.length);
  });
  entries.sort((a, b) => compareOutcome(b.outcome, a.outcome) || a.indices[0] - b.indices[0]);
  return { baseline, entries, irrelevant };
}

/** 대미지 목표에 관계있는 스킬·슬롯이 같은 호석끼리 묶음 */
function classesOf(input: SearchInput, relevant: Set<number>) {
  const keyOf = (t: OwnedTalisman) =>
    JSON.stringify([
      t.skills.filter((s) => relevant.has(s.skillId)).map((s) => [s.skillId, s.level]).sort((a, b) => a[0] - b[0]),
      t.slots.map((s) => `${s.kind[0]}${s.size}`).sort(),
    ]);
  const groups = new Map<string, number[]>();
  let irrelevant = 0;
  input.talismans.forEach((t, i) => {
    if (!t.slots.length && !t.skills.some((s) => relevant.has(s.skillId))) {
      irrelevant++;
      return;
    }
    const k = keyOf(t);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });
  return { classes: [...groups.values()], irrelevant };
}

/** 관계있는 스킬만 남긴 호석 */
const relevantPart = (t: OwnedTalisman, relevant: Set<number>): OwnedTalisman => ({ ...t, skills: t.skills.filter((s) => relevant.has(s.skillId)) });

/**
 * 대미지 목표의 순위. 호석마다 전체 탐색을 하면 느려서(한 번에 0.5~1초):
 *   1) 다른 호석에 완전히 밀리는 호석은 건너뛴다 (그 호석보다 나을 수 없음)
 *   2) 나머지는 "모든 호석·호석 없음으로 찾은 상위 빌드들"에 나온 방어구 안에서만 골라 빠르게 계산
 *   3) 위의 REFINE 개는 전체 방어구로 다시 계산
 */
const REFINE = 3;
/** 빠른 계산에서 조건을 못 맞춘 호석을 전체 탐색하는 최대 수 (넘으면 "가능, 대미지 계산 생략") */
const MAX_FALLBACK = 8;

function rankByDamage(input: SearchInput, solve: Solver, onProgress?: (done: number, total: number) => void): Ranking {
  const relevant = new Set(damageRelevantSkills(input));
  const { classes, irrelevant } = classesOf(input, relevant);
  const rep = (c: number[]) => relevantPart(input.talismans[c[0]], relevant);
  const front = classes.filter((a) => !classes.some((b) => b !== a && talismanCovers(rep(b), rep(a)) && !talismanCovers(rep(a), rep(b))));
  const total = front.length + 2 + Math.min(REFINE, front.length);
  let done = 0;
  const tick = () => onProgress?.(++done, total);

  const withAll = search({ ...input, includeCrafted: false, limit: 5 }, solve);
  tick();
  const start = withAll.hits[0]?.build;
  // 비슷한 문제를 여러 번 푸니까, 전체 최선 빌드에서 출발해 두 번만 다시 계산
  const fast = (over: Partial<SearchInput>): SearchInput => ({ ...input, ...over, damage: { ...input.damage!, iterations: 2, ...(start ? { start } : {}) } });
  const noTalisman = search(fast({ talismans: [], limit: 3 }), solve);
  tick();
  const baseline: Outcome = noTalisman.hits[0]
    ? { ok: true, spareSlots: noTalisman.hits[0].spareSlots, defense: noTalisman.hits[0].defense, damage: noTalisman.hits[0].damage, score: noTalisman.hits[0].score }
    : FAILED;
  const pool = new Set<number>();
  for (const h of [...noTalisman.hits, ...withAll.hits]) for (const p of ARMOR_PARTS) pool.add(h.build.armor[p]!.pieceId);

  const entries: RankEntry[] = [];
  let fallbacks = 0;
  for (const indices of front) {
    const t = input.talismans[indices[0]];
    const one = { talismans: [t], includeCrafted: false };
    let outcome = pool.size ? outcomeOf(fast({ ...one, onlyArmor: [...pool] }), solve) : FAILED;
    let estimated = outcome.ok;
    if (!outcome.ok && search({ ...input, ...one, damage: undefined, limit: 1 }, solve).status === "ok") {
      // 상위 빌드의 방어구로는 안 되지만 다른 방어구로는 조건을 맞춤 → 전체 탐색 (느려서 몇 개까지만)
      outcome = fallbacks++ < MAX_FALLBACK ? outcomeOf(fast(one), solve) : { ok: true, spareSlots: 0, defense: 0 };
      estimated = false;
    }
    entries.push({ indices, outcome, estimated });
    tick();
  }
  entries.sort((a, b) => compareOutcome(b.outcome, a.outcome) || a.indices[0] - b.indices[0]);
  for (const e of entries.slice(0, REFINE)) {
    const full = outcomeOf(fast({ talismans: [input.talismans[e.indices[0]]], includeCrafted: false }), solve);
    if (compareOutcome(full, e.outcome) >= 0) e.outcome = full;
    e.estimated = false;
    tick();
  }
  entries.sort((a, b) => compareOutcome(b.outcome, a.outcome) || a.indices[0] - b.indices[0]);
  const skipped = classes.filter((c) => !front.includes(c)).reduce((a, c) => a + c.length, 0);
  return { baseline, entries, irrelevant, skipped };
}

const strength = (t: OwnedTalisman) => t.skills.reduce((a, s) => a + s.level, 0) * 10 + t.slots.reduce((a, s) => a + s.size, 0);

// ---------------- 새 호석 판정 ----------------

export type Verdict = {
  /** better: 지금 가진 것보다 나음, same: 지금 최선과 같음, worse: 못 미침 */
  verdict: "better" | "same" | "worse";
  current: Outcome;
  withNew: Outcome;
};

/** 새 호석 하나를 목표 빌드에 넣었을 때, 지금 가진 호석(과 제작 호석)의 최선과 비교 */
export function judgeTalisman(given: SearchInput, talisman: OwnedTalisman, solve: Solver): Verdict {
  const { yielding } = settleRules({ ...given, talismans: [...given.talismans, talisman] }, solve);
  const input: SearchInput = { ...given, yielding };
  const current = outcomeOf(input, solve);
  const withNew = outcomeOf({ ...input, talismans: [talisman], includeCrafted: false }, solve);
  const c = compareOutcome(withNew, current);
  return { verdict: c > 0 ? "better" : c === 0 ? "same" : "worse", current, withNew };
}
