// M3.5 호석 기능: 정리(밀리는 호석), 목표 빌드별 순위, 새 호석 판정.
// 장식주가 무한이라 호석의 가치 = 스킬 + 슬롯. 목표 빌드에서는 "그 호석을 넣었을 때 남는 슬롯"으로 비교한다.

import type { OwnedTalisman } from "../data/talismans.ts";
import type { SearchInput, Solver } from "./search.ts";
import { search } from "./search.ts";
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

export type Outcome = { ok: boolean; spareSlots: number; defense: number };

const outcomeOf = (input: SearchInput, solve: Solver): Outcome => {
  const out = search({ ...input, limit: 1 }, solve);
  const hit = out.hits[0];
  return hit ? { ok: true, spareSlots: hit.spareSlots, defense: hit.defense } : { ok: false, spareSlots: 0, defense: 0 };
};

/** a 가 b 보다 나으면 양수 */
export function compareOutcome(a: Outcome, b: Outcome): number {
  if (a.ok !== b.ok) return a.ok ? 1 : -1;
  if (!a.ok) return 0;
  return a.spareSlots - b.spareSlots || a.defense - b.defense;
}

export type RankEntry = {
  /** 같은 결과를 내는 호석들 (목록 순번). 이 목표에 관계있는 스킬·슬롯이 같은 것끼리 묶음 */
  indices: number[];
  outcome: Outcome;
};

export type Ranking = {
  /** 감정 호석 없이 (제작 호석 포함 여부는 입력대로) */
  baseline: Outcome;
  entries: RankEntry[];
  /** 이 목표에 아무것도 보태지 않는 호석 수 (스킬 무관·슬롯 없음) */
  irrelevant: number;
};

/** 목표 빌드에서 보유 호석 하나하나를 꽂았을 때의 결과로 순위. onProgress(끝낸 수, 전체) */
export function rankTalismans(input: SearchInput, solve: Solver, onProgress?: (done: number, total: number) => void): Ranking {
  const relevant = new Set(input.required.map((r) => r.skillId));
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

const strength = (t: OwnedTalisman) => t.skills.reduce((a, s) => a + s.level, 0) * 10 + t.slots.reduce((a, s) => a + s.size, 0);

// ---------------- 새 호석 판정 ----------------

export type Verdict = {
  /** better: 지금 가진 것보다 나음, same: 지금 최선과 같음, worse: 못 미침 */
  verdict: "better" | "same" | "worse";
  current: Outcome;
  withNew: Outcome;
};

/** 새 호석 하나를 목표 빌드에 넣었을 때, 지금 가진 호석(과 제작 호석)의 최선과 비교 */
export function judgeTalisman(input: SearchInput, talisman: OwnedTalisman, solve: Solver): Verdict {
  const current = outcomeOf(input, solve);
  const withNew = outcomeOf({ ...input, talismans: [talisman], includeCrafted: false }, solve);
  const c = compareOutcome(withNew, current);
  return { verdict: c > 0 ? "better" : c === 0 ? "same" : "worse", current, withNew };
}
