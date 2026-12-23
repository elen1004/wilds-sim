// M4.5 장비 추천: 무기별 최대 대미지 순위.
//
// 무기종을 고르면 후보 무기(이 헌터의 아티아 무기 + 일반 무기)마다 "그 무기로 낼 수 있는 최대 기대 대미지"를
// 대미지 탐색(search.ts)으로 구해 줄 세운다. 무기마다 탐색이 1초 안팎이라 후보를 줄인다:
//   1) 다른 무기에 완전히 밀리는 무기(공격력·회심·속성·예리도·슬롯·스킬이 모두 같거나 낮음)는 뺀다
//   2) 나머지는 "대미지 스킬이 모두 최대일 때"의 값(상한)이 큰 순서로 풀고,
//      상한이 이미 찾은 top 등 대미지보다 낮은 무기는 풀지 않는다 (그 무기가 그 위로 올라올 수 없음)

import type { Weapon, WeaponKind } from "../data/schema.ts";
import type { Build, GameIndex, WeaponBonus } from "./build.ts";
import type { DamageSettings, SharpColor, WeaponStats } from "./damage.ts";
import { MELEE, SHARP_COLORS, damageFromLevels, damageIndex, topSharpness, weaponStats } from "./damage.ts";
import type { ElementType, OwnedArtian } from "./profile.ts";
import type { SearchHit, SearchInput, Solver } from "./search.ts";
import { scoreOf, search } from "./search.ts";
import { ARMOR_PARTS } from "../data/schema.ts";

/** 처음에 전체 방어구로 푸는 무기 수 (방어구 모음 만들기) */
const SEED = 3;
/** 마지막에 전체 방어구로 다시 푸는 위쪽 무기 수 */
const REFINE = 5;

export type WeaponCandidate = {
  weaponId: number;
  /** 이 헌터의 아티아 무기면 그 uid */
  artianUid?: string;
  weaponBonus?: WeaponBonus;
  stats: WeaponStats;
};

export type WeaponRankOptions = {
  kind: WeaponKind;
  /** 이 헌터의 아티아 무기 (수치를 입력한 것만 후보) */
  artian: OwnedArtian[];
  /** 순위에 보여 줄 무기 수 (기본 10) */
  top?: number;
  /** 상대의 약점 속성. 있으면 그 속성 무기만 settings.elementHitzone, 다른 속성은 otherElementHitzone */
  weakElement?: ElementType | null;
  otherElementHitzone?: number;
};

export type WeaponRankEntry = WeaponCandidate & {
  /** 대미지 스킬이 모두 최대일 때의 값 (실제로 낼 수 있는 값보다 크거나 같음) */
  bound: number;
  /** 최선 빌드. null 이면 원하는 스킬을 맞출 수 없음 */
  hit: SearchHit | null;
  /** 상위 빌드에 나온 방어구 안에서만 찾은 값 (실제 최대는 이보다 크거나 같음) */
  estimated?: boolean;
};

export type WeaponRanking = {
  /** 대미지 순 (못 맞추는 무기는 뒤) */
  entries: WeaponRankEntry[];
  /** 무기종의 후보 수 (아티아 포함) */
  candidates: number;
  /** 다른 무기에 완전히 밀려서 뺀 수 */
  dominated: number;
  /** 상한이 낮아서 풀지 않은 수 */
  pruned: number;
  /** 원하는 스킬이 있을 때: 1등 무기로 원하는 스킬 없이 낸 대미지 (생존 스킬 등의 비용 보기) */
  topWithoutRequired?: number;
  /** 대미지 계산을 못 하는 이유 (활·보우건 등) */
  problem?: string;
  ms: number;
};

/** 무기종의 후보 무기. 고마 아티아·R8 아티아는 이 헌터가 가진 것(공격력 입력)만 */
export function weaponCandidates(ix: GameIndex, kind: WeaponKind, artian: OwnedArtian[]): WeaponCandidate[] {
  const out: WeaponCandidate[] = [];
  for (const a of artian) {
    const w = ix.weapon.get(a.weaponId);
    if (!w || w.kind !== kind || a.attack === null) continue;
    out.push({
      weaponId: w.id,
      artianUid: a.uid,
      ...(w.gogmaArtian ? { weaponBonus: { set: a.setSkill, group: a.groupSkill } } : {}),
      stats: weaponStats(w, a),
    });
  }
  for (const w of ix.data.weapons) {
    if (w.kind !== kind || w.gogmaArtian || w.artianR8) continue;
    out.push({ weaponId: w.id, stats: weaponStats(w) });
  }
  return out;
}

// ---------------- 지배 ----------------

const sharpRank = (c: SharpColor | null) => (c ? SHARP_COLORS.indexOf(c) : -1);

function slotsDominate(a: number[], b: number[]): boolean {
  const x = [...a].sort((p, q) => q - p);
  const y = [...b].sort((p, q) => q - p);
  if (x.length < y.length) return false;
  return y.every((v, i) => x[i] >= v);
}

/** 무기의 스킬 (고마 아티아의 시리즈·그룹 스킬은 레벨 1 로) */
function skillsOf(w: Weapon, c: WeaponCandidate): Map<number, number> {
  const m = new Map<number, number>();
  for (const s of w.skills) m.set(s.skillId, Math.max(m.get(s.skillId) ?? 0, s.level));
  for (const id of [c.weaponBonus?.set, c.weaponBonus?.group]) if (id != null) m.set(id, Math.max(m.get(id) ?? 0, 1));
  return m;
}

/** a 가 b 보다 모든 면에서 같거나 낫다 (어떤 빌드에서도 b 대신 a 를 쓰면 대미지가 같거나 크다) */
export function weaponDominates(ix: GameIndex, a: WeaponCandidate, b: WeaponCandidate): boolean {
  const wa = ix.weapon.get(a.weaponId)!;
  const wb = ix.weapon.get(b.weaponId)!;
  const sa = a.stats;
  const sb = b.stats;
  if (sa.attack < sb.attack || sa.affinity < sb.affinity) return false;
  if (sb.element && (!sa.element || sa.element.type !== sb.element.type || sa.element.value < sb.element.value)) return false;
  // 속성이 있는 a 는 속성 강화 스킬 쪽으로 빌드가 달라질 수 있지만, b 의 빌드를 그대로 써도 a 가 같거나 크다
  for (let h = 0; h <= 5; h++) if (sharpRank(topSharpness(sa, h)) < sharpRank(topSharpness(sb, h))) return false;
  if (!slotsDominate(wa.slots, wb.slots)) return false;
  const ka = skillsOf(wa, a);
  for (const [id, lv] of skillsOf(wb, b)) if ((ka.get(id) ?? 0) < lv) return false;
  return true;
}

// ---------------- 상한 ----------------

/** 대미지 스킬을 모두 최대로 올렸을 때의 순위 값 (속성 우선도가 1 이면 1타 대미지. 어떤 빌드로도 이보다 클 수 없음) */
export function damageBound(ix: GameIndex, w: WeaponStats, settings: DamageSettings): number {
  const di = damageIndex(ix);
  const levels = new Map<string, number>();
  for (const id of di.damageSkills) {
    const s = ix.skill.get(id)!;
    const max = s.kind === "set" || s.kind === "group" ? Math.max(0, ...(ix.bonus.get(id)?.thresholds.map((t) => t.level) ?? [])) : s.maxLevel;
    const key = di.keyOf.get(id)!;
    levels.set(key, Math.max(levels.get(key) ?? 0, max));
  }
  return damageFromLevels(di, w, levels, settings).score;
}

/** 약점 속성 설정을 무기 하나의 대미지 설정으로 */
export function settingsFor(settings: DamageSettings, w: WeaponStats, opts: Pick<WeaponRankOptions, "weakElement" | "otherElementHitzone">): DamageSettings {
  if (!opts.weakElement || !w.element || w.element.type === opts.weakElement) return settings;
  return { ...settings, elementHitzone: opts.otherElementHitzone ?? 0 };
}

// ---------------- 순위 ----------------

export type WeaponRankInput = Omit<SearchInput, "weaponId" | "weaponBonus" | "artianUid" | "damage"> & {
  settings: DamageSettings;
  weapons: WeaponRankOptions;
};

/** onProgress(끝낸 수, 전체, 지금까지의 순위) */
export function rankWeapons(
  input: WeaponRankInput,
  solve: Solver,
  onProgress?: (done: number, total: number, partial: WeaponRankEntry[]) => void,
): WeaponRanking {
  const started = Date.now();
  const { ix, weapons: opts } = input;
  const top = opts.top ?? 10;
  if (!MELEE.has(opts.kind)) {
    return { entries: [], candidates: 0, dominated: 0, pruned: 0, problem: "활·보우건은 아직 대미지를 계산하지 않아요.", ms: 0 };
  }
  const all = weaponCandidates(ix, opts.kind, opts.artian);
  // 지배되는 무기 빼기 (완전히 같은 것은 앞의 것 = 아티아 먼저)
  const front = all.filter((b, i) => !all.some((a, j) => j !== i && weaponDominates(ix, a, b) && (!weaponDominates(ix, b, a) || j < i)));
  const queue = front
    .map((c) => ({ ...c, bound: damageBound(ix, c.stats, settingsFor(input.settings, c.stats, opts)) }))
    .sort((a, b) => b.bound - a.bound);

  const { settings: _s, weapons: _w, ...base } = input;
  const searchInput = (c: WeaponCandidate, over: Partial<SearchInput> = {}, start?: Build, iterations?: number): SearchInput => ({
    ...base,
    weaponId: c.weaponId,
    ...(c.weaponBonus ? { weaponBonus: c.weaponBonus } : {}),
    ...(c.artianUid ? { artianUid: c.artianUid } : {}),
    limit: 1,
    ...over,
    damage: {
      weapon: c.stats,
      settings: settingsFor(input.settings, c.stats, opts),
      ...(start ? { start: { ...start, weaponId: null, weaponDecorations: [] } } : {}),
      ...(iterations ? { iterations } : {}),
    },
  });

  const done: WeaponRankEntry[] = [];
  const nth = () => {
    const ok = done.filter((e) => e.hit).map((e) => scoreOf(e.hit!)).sort((a, b) => b - a);
    return ok.length >= top ? ok[top - 1] : -Infinity;
  };
  const refine = Math.min(REFINE, top);
  let total = queue.length + refine;
  let progress = 0;
  const tick = () => onProgress?.(++progress, total, sortEntries(done).slice(0, top));
  onProgress?.(0, total, []);

  // 1) 상한이 큰 무기 몇 개를 전체 방어구로 풀어, 쓸 만한 방어구 모음을 만든다.
  //    대미지 탐색은 출발점에 따라 다른 답(예: 속성 강화 쪽 / 슈퍼회심 쪽)에 머물 수 있어서,
  //    속성이 있는 무기와 없는 무기를 섞어 골라 방어구 모음을 다양하게 한다.
  const seeds: number[] = [];
  const hasElement = (i: number) => !!queue[i].stats.element;
  if (queue.length) seeds.push(0);
  const other = queue.findIndex((_, i) => hasElement(i) !== hasElement(0));
  if (other > 0) seeds.push(other);
  for (let i = 1; i < queue.length && seeds.length < SEED; i++) if (!seeds.includes(i)) seeds.push(i);
  const pool = new Set<number>();
  let best: Build | undefined;
  let bestDamage = -Infinity;
  for (const i of seeds) {
    const out = search(searchInput(queue[i], { limit: best ? 1 : 5 }, best, best ? 2 : undefined), solve);
    for (const h of out.hits) for (const p of ARMOR_PARTS) pool.add(h.build.armor[p]!.pieceId);
    done.push({ ...queue[i], hit: out.hits[0] ?? null });
    if (out.hits[0] && scoreOf(out.hits[0]) > bestDamage) {
      best = out.hits[0].build;
      bestDamage = scoreOf(out.hits[0]);
    }
    tick();
  }
  const seeded = new Set(seeds);
  // 2) 나머지는 그 방어구 안에서만 빠르게 (실제 최대는 이 값보다 크거나 같음)
  let pruned = 0;
  for (let i = 0; i < queue.length; i++) {
    if (seeded.has(i)) continue;
    const c = queue[i];
    if (c.bound < nth()) {
      pruned++;
      tick();
      continue;
    }
    let hit = pool.size ? (search(searchInput(c, { onlyArmor: [...pool], yielding: "keep" }, best, 2), solve).hits[0] ?? null) : null;
    let estimated = !!hit;
    if (!hit) {
      // 이 방어구로는 원하는 스킬을 못 맞춤 → 전체 방어구로
      hit = search(searchInput(c, {}, best, 3), solve).hits[0] ?? null;
      estimated = false;
    }
    done.push({ ...c, hit, ...(estimated ? { estimated } : {}) });
    tick();
  }
  total = progress + refine;

  // 3) 위쪽 몇 개는 전체 방어구로 다시
  for (const e of sortEntries(done).slice(0, refine)) {
    if (e.estimated) {
      const full = search(searchInput(e, {}, e.hit!.build, 2), solve).hits[0];
      if (full && scoreOf(full) > scoreOf(e.hit!)) e.hit = full;
      delete e.estimated;
    }
    tick();
  }

  const entries = sortEntries(done).slice(0, top);
  let topWithoutRequired: number | undefined;
  const first = entries[0];
  if (first?.hit && input.required.length) {
    // 원하는 스킬을 빼면 조건이 느슨해질 뿐이라 1등 빌드도 후보다. 탐색이 국소해에 머물러도 1등보다 낮게 나오지 않게 한다
    const found = search(searchInput(first, { required: [] }, first.hit.build, 3), solve).hits[0]?.damage;
    topWithoutRequired = Math.max(found ?? -Infinity, first.hit.damage ?? -Infinity);
    if (!Number.isFinite(topWithoutRequired)) topWithoutRequired = undefined;
  }
  return {
    entries,
    candidates: all.length,
    dominated: all.length - front.length,
    pruned,
    ...(topWithoutRequired !== undefined ? { topWithoutRequired } : {}),
    ms: Date.now() - started,
  };
}

const sortEntries = (list: WeaponRankEntry[]) =>
  [...list].sort((a, b) => (b.hit ? 1 : 0) - (a.hit ? 1 : 0) || (b.hit ? scoreOf(b.hit) : 0) - (a.hit ? scoreOf(a.hit) : 0) || b.bound - a.bound);
