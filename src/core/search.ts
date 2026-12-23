// M3 탐색 엔진: 원하는 스킬 레벨을 만족하는 방어구·호석·장식주 조합을 정수계획(MIP)으로 찾는다.
//
// 결정 변수
//   a<id>  방어구 한 부위 (부위마다 정확히 1개)
//   t<i>   보유 감정 호석 (프로필 목록 순번), c<id> 제작 호석 — 합쳐서 최대 1개
//   d<id>  장식주 개수 (장식주는 무한히 있다고 봄)
// 제약
//   스킬: 방어구 + 호석 + 장식주 + 무기(고정) ≥ 원하는 레벨
//   시리즈·그룹: 그 스킬을 보태는 부위 수(+ 고마 아티아 무기) ≥ 원하는 레벨의 부위 수
//   슬롯: 크기 j 장식주를 크기 k(≥ j) 슬롯에 몇 개 넣는지(u)까지 변수로 두고, 크기별 슬롯 수를 넘지 않게
//     (무기·방어구 슬롯 따로). 그래서 "남는 슬롯"이 실제 배치와 정확히 같다.
// 목표 (최대화): 남는 슬롯 크기 합 × 1000 + 방어력(최대 강화)
//   대미지 목표(M4)면 그 위에 "스킬 레벨 l 이상" 이진 변수마다 대미지 로그 증가분을 더한다 (아래 "대미지 목표").
//
// 문제를 작게 만들려고, 원하는 스킬·슬롯·방어력이 모두 같거나 낮은(지배되는) 방어구·호석은 미리 뺀다.
// 결과는 build.ts 의 summarize() 로 다시 계산해서 조건을 만족하는지 확인한다.

import type { ArmorPart, ArmorPiece, Decoration, SkillLevel, WeaponKind } from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import type { OwnedTalisman, SlotKind } from "../data/talismans.ts";
import type { Build, DecoList, GameIndex, WeaponBonus } from "./build.ts";
import { armorSlots, summarize } from "./build.ts";
import type { DamageSettings, WeaponStats } from "./damage.ts";
import { damageFromLevels, damageIndex, damageOfSummary, levelsByKey } from "./damage.ts";
import type { ResKey } from "./resist.ts";
import { resistOfSummary, resistScore, resistSkills } from "./resist.ts";
import type { PoolIndex } from "./talismanPool.ts";
import { rarityForRequirement, slotsCover } from "./talismanPool.ts";
import { SPARE_SLOT_FILLERS, weaponRule } from "./weaponRules.ts";

export type Requirement = { skillId: number; level: number };

export type SearchInput = {
  ix: GameIndex;
  /** 무기는 고정 (빌더에서 고른 것). 장식주는 탐색 */
  weaponId: number | null;
  weaponBonus?: WeaponBonus;
  artianUid?: string;
  talismans: OwnedTalisman[];
  /** 한계돌파한 방어구 id */
  transcended: number[];
  required: Requirement[];
  /** 부위 고정 */
  fixed?: Partial<Record<ArmorPart, number>>;
  /** 쓰지 않을 방어구 id */
  excluded?: number[];
  /** 있으면 이 방어구 id 중에서만 고른다 (호석 순위의 빠른 계산용) */
  onlyArmor?: number[];
  /** 제작 호석도 후보로 (기본 true) */
  includeCrafted?: boolean;
  /** 결과 개수 (기본 5) */
  limit?: number;
  /** 있으면 조건을 지키는 빌드 중 기대 대미지가 가장 큰 것을 찾는다 */
  damage?: {
    weapon: WeaponStats;
    settings: DamageSettings;
    /** 가치 다시 계산 반복 횟수 (기본 5) */
    iterations?: number;
    /** 첫 기준 빌드 (없으면 필수 스킬만) — 비슷한 문제를 여러 번 풀 때 빨리 수렴하게 */
    start?: Build;
  };
  /**
   * 속성 내성. damage 가 없으면 고른 속성들의 내성 합을 최대화하고,
   * damage 와 함께면 "내성 합 min 이상" 조건만 걸고 대미지를 최대화한다.
   */
  resist?: { elements: ResKey[]; min?: number };
  /**
   * 무기종 필수 스킬 중 양보할 수 있는 것(RequiredSkill.yields)을 어떻게 할지.
   * 없으면 넣고 찾되 불가능할 때만 뺀다. keep = 늘 넣음, skip = 늘 뺌 (여러 탐색을 같은 조건으로 비교할 때, settleRules)
   */
  yielding?: "keep" | "skip";
};

export type SearchHit = {
  build: Build;
  /** 남는 슬롯 크기 합 (무기·방어구·호석) */
  spareSlots: number;
  defense: number;
  /** 대미지 목표일 때 1타 기대 대미지 */
  damage?: number;
  /** 대미지 목표의 순위 값 (속성 우선도 반영). 이 값이 큰 순서로 줄 세움 */
  score?: number;
  /** 내성 조건이 있을 때 고른 속성들의 내성 합 (방어구 + 스킬) */
  resist?: number;
};

export type SearchOutput =
  | { status: "ok"; hits: SearchHit[]; stats: SearchStats }
  | { status: "infeasible"; hits: []; stats: SearchStats };

export type SearchStats = { armor: number; talismans: number; decorations: number; solves: number; ms: number };

/** LP 텍스트를 풀어서 변수 값을 돌려주는 함수 (브라우저는 Web Worker 의 HiGHS, 테스트는 Node 의 HiGHS) */
/** gap: 최적과의 허용 상대 차이 (대미지 목표에서 속도를 위해 조금 느슨하게) */
export type Solver = (lp: string, opts?: { gap?: number }) => { status: string; values: Record<string, number> };

/** 대미지 목표의 허용 차이: 목표값의 0.1% ≈ 대미지 0.06% */
const DAMAGE_GAP = 1e-3;

// ---------------- 후보 ----------------

type Candidate = {
  name: string;
  /** 관련 스킬·시리즈별 기여 (needs 순서) */
  contrib: number[];
  armorSlots: number[];
  weaponSlots: number[];
  defense: number;
  /** 고른 속성들의 방어구 기본 내성 합 (내성 목표일 때만) */
  resist?: number;
};

type Need = { skillId: number; level: number; bonus: boolean };

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function slotsDominate(a: number[], b: number[]): boolean {
  if (a.length < b.length) return false;
  for (let i = 0; i < b.length; i++) if (a[i] < b[i]) return false;
  return true;
}

/** a 가 b 보다 모든 면에서 같거나 낫다 */
function dominates(a: Candidate, b: Candidate): boolean {
  for (let i = 0; i < a.contrib.length; i++) if (a.contrib[i] < b.contrib[i]) return false;
  if ((a.resist ?? 0) < (b.resist ?? 0)) return false;
  return a.defense >= b.defense && slotsDominate(a.armorSlots, b.armorSlots) && slotsDominate(a.weaponSlots, b.weaponSlots);
}

/** 지배되는 후보를 뺀다. 완전히 같은 것은 앞의 것만 남긴다 */
export function pruneDominated<T extends Candidate>(list: T[]): T[] {
  const keep: T[] = [];
  outer: for (let i = 0; i < list.length; i++) {
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      if (dominates(list[j], list[i]) && (!dominates(list[i], list[j]) || j < i)) continue outer;
    }
    keep.push(list[i]);
  }
  return keep;
}

type ArmorCandidate = Candidate & { piece: ArmorPiece; transcended: boolean };
type TalismanCandidate = Candidate &
  (
    | { kind: "owned"; index: number }
    | { kind: "crafted"; charmId: number }
    /** 필요 호석 역탐색용: 생성표에서 나올 수 있는 가상의 호석. strength 가 낮을수록 얻기 쉬운 것으로 본다 */
    | { kind: "virtual"; talisman: OwnedTalisman; strength: number }
  );

type ModelOptions = {
  /** 이 조건 줄의 값(스킬 포인트·부위 수)을 최대화 (추가 스킬 검색용). 없으면 남는 슬롯·방어력 */
  objectiveNeed?: number;
  /** 보유·제작 호석 대신 이 가상 호석 중 하나를 반드시 쓰고, strength 가 가장 낮은 것을 고른다 */
  virtual?: VirtualTalisman[];
  /** 대미지 목표: needs 순번 → 레벨 1, 2, … 에 오를 때의 가치 (대미지 로그 증가분) */
  levelWeights?: Map<number, number[]>;
  /** 내성: needs 순번 → 레벨 1, 2, … 에 오를 때 늘어나는 내성 합. objective 면 최대화, min 이면 하한 */
  resist?: { gains: Map<number, number[]>; objective: boolean; min?: number };
  /** 이 중 하나는 레벨 level 이상 (index = 조건 줄 순번) */
  oneOf?: { index: number; level: number }[];
};

export type VirtualTalisman = { skills: SkillLevel[]; slots: { kind: SlotKind; size: number }[]; strength: number };

function weaponKindOf(input: SearchInput): WeaponKind | null {
  return input.damage?.weapon.kind ?? (input.weaponId !== null ? (input.ix.weapon.get(input.weaponId)?.kind ?? null) : null);
}

/** 무기종 규칙(weaponRules.ts)의 스킬 이름 → 스킬 id */
function skillIdsByName(ix: GameIndex, names: string[]): number[] {
  return ix.data.skills.filter((s) => names.includes(s.name.ko)).map((s) => s.id);
}

/** 무기종 때문에 자동으로 들어가는 필수 스킬 (예: 건랜스 포술 3·포탄 장전 2) */
export function weaponRequirements(ix: GameIndex, kind: WeaponKind | null, skipYielding = false): Requirement[] {
  return weaponRule(kind).required.filter((r) => !(skipYielding && r.yields)).flatMap((r) => {
    const s = ix.data.skills.find((x) => x.name.ko === r.name);
    return s ? [{ skillId: s.id, level: r.level }] : [];
  });
}

function needsFor(input: SearchInput): Need[] {
  const { ix } = input;
  const out: Need[] = [];
  const all = [...input.required];
  for (const r of weaponRequirements(ix, weaponKindOf(input), input.yielding === "skip")) {
    const i = all.findIndex((x) => x.skillId === r.skillId);
    if (i < 0) all.push(r);
    else if (all[i].level < r.level) all[i] = r;
  }
  for (const r of all) {
    const s = ix.skill.get(r.skillId);
    if (!s || r.level <= 0) continue;
    out.push({ skillId: r.skillId, level: Math.min(r.level, s.maxLevel), bonus: s.kind === "set" || s.kind === "group" });
  }
  return out;
}

function contribution(needs: Need[], skills: SkillLevel[], bonusSkills: number[] = []): number[] {
  return needs.map((n) => (n.bonus ? (bonusSkills.includes(n.skillId) ? 1 : 0) : sum(skills.filter((s) => s.skillId === n.skillId).map((s) => s.level))));
}

function candidates(input: SearchInput, needs: Need[]) {
  const { ix } = input;
  const transcended = new Set(input.transcended);
  const excluded = new Set(input.excluded ?? []);
  const elements = input.resist?.elements ?? [];
  const only = input.onlyArmor ? new Set(input.onlyArmor) : null;
  const armor = new Map<ArmorPart, ArmorCandidate[]>();
  for (const part of ARMOR_PARTS) {
    const fixedId = input.fixed?.[part];
    const pieces = ix.data.armor.filter(
      (p) => p.part === part && (fixedId !== undefined ? p.id === fixedId : !excluded.has(p.id) && (!only || only.has(p.id))),
    );
    const list = pieces.map((piece): ArmorCandidate => {
      const t = transcended.has(piece.id) && !!piece.transcendSlots;
      return {
        name: `a${piece.id}`,
        piece,
        transcended: t,
        contrib: contribution(needs, piece.skills, piece.bonusSkills),
        armorSlots: [...armorSlots(piece, t)].sort((a, b) => b - a),
        weaponSlots: [],
        defense: piece.defense.max,
        ...(elements.length ? { resist: resistScore(piece.resistances, elements) } : {}),
      };
    });
    armor.set(part, pruneDominated(list));
  }

  const talismans: TalismanCandidate[] = [];
  input.talismans.forEach((t, index) => {
    talismans.push({
      kind: "owned",
      index,
      name: `t${index}`,
      contrib: contribution(needs, t.skills),
      armorSlots: t.slots.filter((s) => s.kind === "armor").map((s) => s.size).sort((a, b) => b - a),
      weaponSlots: t.slots.filter((s) => s.kind === "weapon").map((s) => s.size).sort((a, b) => b - a),
      defense: 0,
    });
  });
  if (input.includeCrafted !== false) {
    for (const c of ix.data.charms) {
      talismans.push({ kind: "crafted", charmId: c.id, name: `c${c.id}`, contrib: contribution(needs, c.skills), armorSlots: [], weaponSlots: [], defense: 0 });
    }
  }
  // 아무것도 보태지 않는 호석은 "호석 없음"과 같으니 뺀다 (슬롯이 있으면 남김)
  const useful = talismans.filter((t) => t.contrib.some((v) => v > 0) || t.armorSlots.length > 0 || t.weaponSlots.length > 0);

  const needSkills = new Set(needs.filter((n) => !n.bonus).map((n) => n.skillId));
  const relevantDecos = ix.data.decorations.filter((d) => d.skills.some((s) => needSkills.has(s.skillId)));
  // 같은 종류(무기/방어구)에서 슬롯이 같거나 작고 원하는 스킬을 같거나 많이 주는 장식주가 있으면 뺀다
  const decoContrib = new Map(relevantDecos.map((d) => [d.id, contribution(needs, d.skills)]));
  const decoBetter = (a: Decoration, b: Decoration) =>
    a.kind === b.kind && a.slot <= b.slot && decoContrib.get(a.id)!.every((v, i) => v >= decoContrib.get(b.id)![i]);
  // 원하는 스킬을 똑같이 주는 장식주끼리는 덤 스킬로 고른다: 무기에 쓸모 있는 것(명검·장인) > 없음 > 효과 없는 것(태도의 수세 등)
  const rule = weaponRule(weaponKindOf(input));
  const preferred = new Set(skillIdsByName(ix, rule.preferred));
  const useless = new Set(skillIdsByName(ix, rule.useless));
  const extraScore = (d: Decoration) =>
    sum(d.skills.filter((s) => !needSkills.has(s.skillId)).map((s) => (preferred.has(s.skillId) ? 1 : useless.has(s.skillId) ? -1 : 0)));
  const tieWins = (o: Decoration, d: Decoration, j: number, i: number) =>
    extraScore(o) > extraScore(d) || (extraScore(o) === extraScore(d) && (o.slot < d.slot || (o.slot === d.slot && j < i)));
  const decorations = relevantDecos.filter(
    (d, i) => !relevantDecos.some((o, j) => j !== i && decoBetter(o, d) && (!decoBetter(d, o) || tieWins(o, d, j, i))),
  );
  return { armor, talismans: pruneDominated(useful), decorations };
}

// ---------------- LP 만들기 ----------------

type Model = {
  lp: (extraCuts: string[]) => string;
  armor: Map<ArmorPart, ArmorCandidate[]>;
  talismans: TalismanCandidate[];
  decorations: Decoration[];
  weaponSlots: number[];
};

/** 대미지 로그 증가분 1 = 목표값 DAMAGE_SCALE (남는 슬롯 1칸 = 1000 보다 훨씬 크게: 0.01% 차이 > 슬롯 10칸) */
const DAMAGE_SCALE = 1e8;
/** 내성 1 = 목표값 RESIST_SCALE (남는 슬롯 1칸 = 1000, 방어력 1 = 1 보다 크게) */
const RESIST_SCALE = 1e6;

/** "+ 2 a1 - 1 a2" → "- 2 a1 + 1 a2" */
function negate(body: string): string {
  return body.replace(/(^|\s)([+-])(?= )/g, (_m, sp: string, sign: string) => `${sp}${sign === "+" ? "-" : "+"}`);
}

function term(coef: number, name: string): string {
  if (coef === 0) return "";
  return `${coef < 0 ? "-" : "+"} ${Math.abs(coef)} ${name}`;
}

function buildModel(input: SearchInput, needs: Need[], opts: ModelOptions = {}): Model | null {
  const { ix } = input;
  const objectiveNeed = opts.objectiveNeed;
  const found = candidates(input, needs);
  const { armor, decorations } = found;
  const talismans: TalismanCandidate[] = opts.virtual
    ? opts.virtual.map((v, i) => ({
        kind: "virtual",
        talisman: { rarity: 0, skills: v.skills, slots: v.slots, favorite: false },
        strength: v.strength,
        name: `v${i}`,
        contrib: contribution(needs, v.skills),
        armorSlots: v.slots.filter((s) => s.kind === "armor").map((s) => s.size).sort((a, b) => b - a),
        weaponSlots: v.slots.filter((s) => s.kind === "weapon").map((s) => s.size).sort((a, b) => b - a),
        defense: 0,
      }))
    : found.talismans;
  const weapon = input.weaponId !== null ? ix.weapon.get(input.weaponId) : undefined;
  const weaponSlots = weapon ? [...weapon.slots].sort((a, b) => b - a) : [];
  const weaponSkills = weapon?.skills ?? [];
  const weaponBonus = weapon?.gogmaArtian ? [input.weaponBonus?.set, input.weaponBonus?.group].filter((x): x is number => x != null) : [];
  for (const part of ARMOR_PARTS) if ((armor.get(part) ?? []).length === 0) return null;

  const rows: string[] = [];
  const needBodies: string[] = [];
  const haves: number[] = [];
  const allArmor = ARMOR_PARTS.flatMap((p) => armor.get(p)!);
  for (const part of ARMOR_PARTS) rows.push(`part_${part}: ${armor.get(part)!.map((c) => `+ 1 ${c.name}`).join(" ")} = 1`);
  if (talismans.length) rows.push(`tal: ${talismans.map((c) => `+ 1 ${c.name}`).join(" ")} ${opts.virtual ? "=" : "<="} 1`);
  else if (opts.virtual) return null;

  needs.forEach((n, i) => {
    const parts: string[] = [];
    for (const c of allArmor) parts.push(term(c.contrib[i], c.name));
    for (const c of talismans) parts.push(term(c.contrib[i], c.name));
    let have = 0;
    if (n.bonus) {
      have = weaponBonus.includes(n.skillId) ? 1 : 0;
      const rule = ix.bonus.get(n.skillId);
      // 레벨 0 (추가 스킬 검색·대미지 목표에서 후보만 넣을 때)은 조건 없음
      const th = n.level <= 0 ? 0 : (rule?.thresholds.find((t) => t.level >= n.level)?.pieces ?? 99);
      const rhs = Math.max(0, th - have);
      const body = parts.filter(Boolean).join(" ");
      needBodies[i] = body;
      haves[i] = have;
      rows.push(`need${i}: ${body || `0 ${allArmor[0].name}`} >= ${rhs}`);
      return;
    }
    have = sum(weaponSkills.filter((s) => s.skillId === n.skillId).map((s) => s.level));
    for (const d of decorations) parts.push(term(sum(d.skills.filter((s) => s.skillId === n.skillId).map((s) => s.level)), `d${d.id}`));
    const body = parts.filter(Boolean).join(" ");
    needBodies[i] = body;
    haves[i] = have;
    rows.push(`need${i}: ${body || `0 ${allArmor[0].name}`} >= ${n.level - have}`);
  });

  // 대미지 목표: y<i>_<l> = 조건 줄 i 의 스킬이 레벨 l 이상이면 1 (l 이 커질수록 앞 레벨도 1)
  const levelVars: string[] = [];
  const levelObj: string[] = [];
  const allWeights = new Map(opts.levelWeights ?? []);
  for (const [i, gains] of opts.resist?.gains ?? []) {
    const w = allWeights.get(i) ?? [];
    allWeights.set(i, gains.map((_, k) => w[k] ?? 0));
  }
  if (opts.resist) {
    const coefs: [number, string][] = allArmor.map((c) => [c.resist ?? 0, c.name]);
    for (const [i, gains] of opts.resist.gains) gains.forEach((g, k) => coefs.push([g, `y${i}_${k + 1}`]));
    if (opts.resist.objective) levelObj.push(...coefs.map(([v, name]) => term(v * RESIST_SCALE, name)));
    const body = coefs.map(([v, name]) => term(v, name)).filter(Boolean).join(" ");
    if (opts.resist.min !== undefined) rows.push(`resist: ${body || `0 ${allArmor[0].name}`} >= ${opts.resist.min}`);
  }
  for (const [i, weights] of allWeights) {
    const n = needs[i];
    const negBody = negate(needBodies[i] ?? "");
    weights.forEach((w, k) => {
      const l = k + 1;
      const y = `y${i}_${l}`;
      levelVars.push(y);
      levelObj.push(term(Math.round(w * DAMAGE_SCALE), y));
      if (n.bonus) {
        const th = ix.bonus.get(n.skillId)?.thresholds.find((t) => t.level >= l)?.pieces ?? 99;
        rows.push(`lv${i}_${l}: ${th} ${y} ${negBody} <= ${haves[i]}`);
      } else if (l > 1) rows.push(`lvo${i}_${l}: + 1 ${y} - 1 y${i}_${l - 1} <= 0`);
    });
    if (!n.bonus && weights.length) rows.push(`lv${i}: ${weights.map((_, k) => `+ 1 y${i}_${k + 1}`).join(" ")} ${negBody} <= ${haves[i]}`);
  }

  // 이 중 하나는 꼭: one<i> = 조건 줄 i 의 스킬이 그 레벨 이상이면 1 → 합이 1 이상
  const oneVars = (opts.oneOf ?? []).map(({ index, level }) => {
    rows.push(`one_lv${index}: + ${level} one${index} ${negate(needBodies[index] ?? "")} <= ${haves[index]}`);
    return `one${index}`;
  });
  if (oneVars.length) rows.push(`one_of: ${oneVars.map((v) => `+ 1 ${v}`).join(" ")} >= 1`);

  // 슬롯 배치: u_<종류><슬롯크기k><장식주크기j> = 크기 k 슬롯에 넣은 크기 j 장식주 수 (j ≤ k)
  const usage: string[] = [];
  const usageObj: string[] = [];
  for (const kind of ["armor", "weapon"] as SlotKind[]) {
    const tag = kind === "armor" ? "a" : "w";
    for (const j of [1, 2, 3]) {
      const decoTerms = decorations.filter((d) => d.kind === kind && d.slot === j).map((d) => `+ 1 d${d.id}`);
      if (!decoTerms.length) continue;
      const placed = [1, 2, 3].filter((k) => k >= j).map((k) => `- 1 u${tag}${k}${j}`);
      rows.push(`put_${kind}${j}: ${[...decoTerms, ...placed].join(" ")} = 0`);
    }
    for (const k of [1, 2, 3]) {
      const used = [1, 2, 3].filter((j) => j <= k).map((j) => `u${tag}${k}${j}`);
      usage.push(...used);
      usageObj.push(...used.map((u) => term(-1000 * k, u)));
      const slotTerms: string[] = [];
      const exact = (slots: number[]) => slots.filter((x) => x === k).length;
      if (kind === "armor") for (const c of allArmor) slotTerms.push(term(-exact(c.armorSlots), c.name));
      for (const c of talismans) slotTerms.push(term(-exact(kind === "armor" ? c.armorSlots : c.weaponSlots), c.name));
      const fixedCap = kind === "weapon" ? exact(weaponSlots) : 0;
      rows.push(`cap_${kind}${k}: ${[...used.map((u) => `+ 1 ${u}`), ...slotTerms.filter(Boolean)].join(" ")} <= ${fixedCap}`);
    }
  }

  const obj: string[] = [];
  for (const c of allArmor) obj.push(term(1000 * sum(c.armorSlots) + c.defense, c.name));
  for (const c of talismans) {
    const strength = c.kind === "virtual" ? c.strength : 0;
    obj.push(term(1000 * (sum(c.armorSlots) + sum(c.weaponSlots)) - 1_000_000 * strength, c.name));
  }
  obj.push(...usageObj, ...levelObj);
  const objective =
    (objectiveNeed !== undefined ? needBodies[objectiveNeed] : obj.filter(Boolean).join(" ")) || `0 ${allArmor[0].name}`;

  const binaries = [...allArmor.map((c) => c.name), ...talismans.map((c) => c.name), ...levelVars, ...oneVars];
  const generals = [...decorations.map((d) => `d${d.id}`), ...usage];
  const lp = (cuts: string[]) =>
    [
      "Maximize",
      ` obj: ${objective}`,
      "Subject To",
      ...rows.map((r) => ` ${r}`),
      ...cuts.map((r, i) => ` cut${i}: ${r}`),
      "Bounds",
      ...generals.map((g) => ` 0 <= ${g} <= 20`),
      "Binary",
      ` ${binaries.join(" ")}`,
      ...(generals.length ? ["General", ` ${generals.join(" ")}`] : []),
      "End",
    ].join("\n");
  return { lp, armor, talismans, decorations, weaponSlots };
}

// ---------------- 결과 → 빌드 ----------------

type Slot = { owner: "weapon" | "talisman" | ArmorPart; index: number; size: number; kind: SlotKind; deco: number | null };

function toBuild(input: SearchInput, model: Model, values: Record<string, number>): SearchHit {
  const on = (name: string) => (values[name] ?? 0) > 0.5;
  const build: Build = {
    weaponId: input.weaponId,
    weaponDecorations: [],
    ...(input.weaponBonus ? { weaponBonus: input.weaponBonus } : {}),
    ...(input.artianUid ? { artianUid: input.artianUid } : {}),
    armor: {},
    talisman: null,
  };
  const slots: Slot[] = model.weaponSlots.map((size, index) => ({ owner: "weapon", index, size, kind: "weapon", deco: null }));
  let defense = 0;
  for (const part of ARMOR_PARTS) {
    const c = model.armor.get(part)!.find((x) => on(x.name))!;
    defense += c.defense;
    const pieceSlots = armorSlots(c.piece, c.transcended);
    build.armor[part] = { pieceId: c.piece.id, transcended: c.transcended, decorations: pieceSlots.map(() => null) };
    pieceSlots.forEach((size, index) => slots.push({ owner: part, index, size, kind: "armor", deco: null }));
  }
  const tal = model.talismans.find((x) => on(x.name));
  if (tal?.kind === "owned" || tal?.kind === "virtual") {
    const t = tal.kind === "owned" ? input.talismans[tal.index] : tal.talisman;
    build.talisman = { kind: "owned", talisman: t, decorations: t.slots.map(() => null) };
    t.slots.forEach((s, index) => slots.push({ owner: "talisman", index, size: s.size, kind: s.kind, deco: null }));
  } else if (tal?.kind === "crafted") {
    build.talisman = { kind: "crafted", charmId: tal.charmId };
  }

  // 장식주: 큰 것부터, 들어가는 가장 작은 빈 슬롯에
  const decos: Decoration[] = [];
  for (const d of model.decorations) for (let n = Math.round(values[`d${d.id}`] ?? 0); n > 0; n--) decos.push(d);
  decos.sort((a, b) => b.slot - a.slot);
  for (const d of decos) {
    const free = slots.filter((s) => s.deco === null && s.kind === d.kind && s.size >= d.slot).sort((a, b) => a.size - b.size)[0];
    if (!free) throw new Error(`장식주 ${d.name.ko} 를 끼울 슬롯이 없음 (모델 오류)`);
    free.deco = d.id;
  }
  const listFor = (owner: Slot["owner"]): DecoList => slots.filter((s) => s.owner === owner).sort((a, b) => a.index - b.index).map((s) => s.deco);
  build.weaponDecorations = listFor("weapon");
  for (const part of ARMOR_PARTS) build.armor[part]!.decorations = listFor(part);
  if (build.talisman?.kind === "owned") build.talisman.decorations = listFor("talisman");

  const spareSlots = sum(slots.filter((s) => s.deco === null).map((s) => s.size));
  return { build, spareSlots, defense };
}

/**
 * 방어구·호석의 빈 방어구 슬롯을 SPARE_SLOT_FILLERS 순서대로 채운다 (스킬 최대 레벨을 넘지 않게).
 * 대미지 탐색 결과에만 쓴다: 빈 칸을 그냥 두면 게임에선 예전 장식주(내열주 등)가 남아 쓸모없는 덤이 됨. 채웠으면 true
 */
export function fillSpareSlots(ix: GameIndex, build: Build): boolean {
  const fillers = SPARE_SLOT_FILLERS.map((n) => ix.data.decorations.find((d) => d.name.ko === n)).filter((d): d is Decoration => !!d && d.kind === "armor");
  if (!fillers.length) return false;
  const levels = new Map<number, number>();
  for (const s of summarize(build, ix).skills) levels.set(s.skillId, s.level);
  const room = (d: Decoration) => d.skills.every((x) => (levels.get(x.skillId) ?? 0) + x.level <= (ix.skill.get(x.skillId)?.maxLevel ?? 0));
  const free: { list: DecoList; index: number; size: number }[] = [];
  for (const part of ARMOR_PARTS) {
    const eq = build.armor[part];
    const piece = eq && ix.armor.get(eq.pieceId);
    if (!eq || !piece) continue;
    armorSlots(piece, eq.transcended).forEach((size, index) => { if (eq.decorations[index] == null) free.push({ list: eq.decorations, index, size }); });
  }
  if (build.talisman?.kind === "owned") {
    const t = build.talisman;
    t.talisman.slots.forEach((s, index) => { if (s.kind === "armor" && t.decorations[index] == null) free.push({ list: t.decorations, index, size: s.size }); });
  }
  free.sort((a, b) => a.size - b.size);
  let changed = false;
  for (const slot of free) {
    const d = fillers.find((f) => f.slot <= slot.size && room(f));
    if (!d) continue;
    slot.list[slot.index] = d.id;
    for (const x of d.skills) levels.set(x.skillId, (levels.get(x.skillId) ?? 0) + x.level);
    changed = true;
  }
  return changed;
}

/** 결과 빌드가 조건을 만족하는지 빌더 계산으로 확인. 문제 목록(없으면 빈 배열) */
export function checkHit(input: SearchInput, hit: SearchHit): string[] {
  const summary = summarize(hit.build, input.ix);
  const problems = [...summary.problems];
  // 양보할 수 있는 스킬은 빠져도 문제가 아님
  for (const r of needsFor(input.yielding ? input : { ...input, yielding: "skip" })) {
    const level = r.bonus
      ? (summary.bonuses.find((b) => b.skillId === r.skillId)?.level ?? 0)
      : (summary.skills.find((s) => s.skillId === r.skillId)?.level ?? 0);
    if (level < r.level) problems.push(`${input.ix.skill.get(r.skillId)?.name.ko} Lv${level} < ${r.level}`);
  }
  return problems;
}

// ---------------- 탐색 ----------------

const hasYielding = (input: SearchInput) =>
  input.yielding === undefined && weaponRule(weaponKindOf(input)).required.some((r) => r.yields);

/** 양보할 수 있는 무기종 규칙을 넣을지 뺄지 한 번 정해서, 이어지는 탐색들이 같은 조건을 쓰게 한다 */
export function settleRules(input: SearchInput, solve: Solver): SearchInput {
  if (!hasYielding(input)) return input;
  const keep: SearchInput = { ...input, yielding: "keep" };
  const possible = searchOnce({ ...keep, damage: undefined, limit: 1 }, solve).status === "ok";
  return possible ? keep : { ...input, yielding: "skip" };
}

export function search(input: SearchInput, solve: Solver): SearchOutput {
  const out = searchOnce(input, solve);
  // 슬롯이 모자라 양보할 수 있는 필수 스킬(랜스·건랜스의 공격적인 방어)까지는 못 넣으면 빼고 다시
  return out.status === "infeasible" && hasYielding(input) ? searchOnce({ ...input, yielding: "skip" }, solve) : out;
}

function searchOnce(input: SearchInput, solve: Solver): SearchOutput {
  if (input.damage) return searchDamage(input, solve);
  const started = Date.now();
  const { needs, resist } = withResist(input, needsFor(input), true);
  const model = buildModel(input, needs, { resist });
  const stats: SearchStats = { armor: 0, talismans: 0, decorations: 0, solves: 0, ms: 0 };
  if (!model) return { status: "infeasible", hits: [], stats: { ...stats, ms: Date.now() - started } };
  countModel(stats, model);
  const hits = collect(input, model, input.limit ?? 5, solve, stats);
  stats.ms = Date.now() - started;
  hits.sort((a, b) => (b.resist ?? 0) - (a.resist ?? 0) || b.spareSlots - a.spareSlots || b.defense - a.defense);
  return hits.length ? { status: "ok", hits, stats } : { status: "infeasible", hits: [], stats };
}

function countModel(stats: SearchStats, model: Model) {
  stats.armor = sum(ARMOR_PARTS.map((p) => model.armor.get(p)!.length));
  stats.talismans = model.talismans.length;
  stats.decorations = model.decorations.length;
}

const chosenArmor = (model: Model, values: Record<string, number>) =>
  ARMOR_PARTS.map((p) => model.armor.get(p)!.find((c) => (values[c.name] ?? 0) > 0.5)!.name);

/** 같은 방어구 조합이 다시 나오지 않게 하면서 limit 개까지 */
function collect(input: SearchInput, model: Model, limit: number, solve: Solver, stats: SearchStats, gap?: number): SearchHit[] {
  const hits: SearchHit[] = [];
  const cuts: string[] = [];
  while (hits.length < limit) {
    const result = solve(model.lp(cuts), gap !== undefined ? { gap } : undefined);
    stats.solves++;
    if (result.status !== "Optimal") break;
    const hit = toBuild(input, model, result.values);
    if (input.resist) hit.resist = hitResist(input, hit.build);
    hits.push(hit);
    // 호석만 바꾼 결과는 의미가 적어서 방어구 조합 단위로 뺀다
    const chosen = chosenArmor(model, result.values);
    cuts.push(`${chosen.map((n) => `+ 1 ${n}`).join(" ")} <= ${chosen.length - 1}`);
  }
  return hits;
}

// ---------------- 속성 내성 ----------------

export function hitResist(input: SearchInput, build: Build): number {
  return resistScore(resistOfSummary(input.ix, summarize(build, input.ix)).total, input.resist?.elements ?? []);
}

/** 내성 스킬(고른 속성 내성·방어)을 레벨 0 조건 줄로 더하고, 줄마다 레벨별 내성 증가분을 돌려준다 */
function withResist(input: SearchInput, base: Need[], objective: boolean): { needs: Need[]; resist?: ModelOptions["resist"] } {
  const r = input.resist;
  if (!r || !r.elements.length || (!objective && r.min === undefined)) return { needs: base };
  const needs = [...base];
  const gains = new Map<number, number[]>();
  for (const [skillId, table] of resistSkills(input.ix)) {
    const levels = Math.max(0, ...r.elements.map((k) => table[k]?.length ?? 0));
    const cumulative = Array.from({ length: levels }, (_, l) => sum(r.elements.map((k) => table[k]?.[l] ?? 0)));
    if (!cumulative.some((v) => v > 0)) continue;
    let i = needs.findIndex((n) => n.skillId === skillId);
    if (i < 0) i = needs.push({ skillId, level: 0, bonus: false }) - 1;
    gains.set(i, cumulative.map((v, l) => v - (l ? cumulative[l - 1] : 0)));
  }
  return { needs, resist: { gains, objective, ...(r.min !== undefined ? { min: r.min } : {}) } };
}

/** 내성 목표(대미지 없이)에서 의미 있는 스킬 id */
export function resistRelevantSkills(input: SearchInput): number[] {
  if (input.damage) return [];
  return withResist(input, [], true).needs.map((n) => n.skillId);
}

export type TradeoffPoint = { min: number; hit: SearchHit };

/**
 * 내성 ↔ 대미지: 대미지 최대 빌드의 내성부터 내성 최대까지 몇 단계로 "내성 N 이상에서 대미지 최대"를 푼다.
 * input 에 damage 와 resist.elements 가 있어야 한다. onProgress(끝낸 수, 전체)
 */
export function resistTradeoff(given: SearchInput, solve: Solver, steps = 4, onProgress?: (done: number, total: number, partial: TradeoffPoint[]) => void): TradeoffPoint[] {
  const input = settleRules(given, solve);
  if (!input.damage || !input.resist?.elements.length) throw new Error("대미지 설정과 속성이 필요해요");
  const elements = input.resist.elements;
  const total = steps + 2;
  const points: TradeoffPoint[] = [];
  const top = search({ ...input, limit: 1 }, solve).hits[0];
  onProgress?.(1, total, points);
  if (!top) return [];
  points.push({ min: top.resist!, hit: top });
  const most = search({ ...input, damage: undefined, resist: { elements }, limit: 1 }, solve).hits[0];
  onProgress?.(2, total, points);
  const low = top.resist!;
  const high = most?.resist ?? low;
  for (let k = 1; k <= steps; k++) {
    const min = Math.ceil(low + ((high - low) * k) / steps);
    if (min <= points[points.length - 1].hit.resist!) {
      onProgress?.(k + 2, total, points);
      continue;
    }
    const prev = points[points.length - 1].hit.build;
    const hit = search({ ...input, resist: { elements, min }, limit: 1, damage: { ...input.damage, iterations: 3, start: prev } }, solve).hits[0];
    if (hit) points.push({ min, hit });
    onProgress?.(k + 2, total, points);
  }
  return points;
}

// ---------------- 대미지 목표 ----------------
//
// 대미지는 스킬 효과의 곱이라 선형이 아니다. 그래서 "기준 빌드"에서 스킬 하나만 레벨을 바꿨을 때의
// 대미지 로그 증가분을 레벨 변수의 가치로 두고 풀고, 나온 빌드를 새 기준으로 다시 푸는 것을 반복한다.
// 결과는 정확한 공식(damage.ts)으로 다시 계산해서 순위를 매긴다.

function skillLevelsOf(input: SearchInput, build: Build): Map<string, number> {
  const summary = summarize(build, input.ix);
  return levelsByKey(input.ix, [
    ...summary.skills.map((s) => ({ skillId: s.skillId, level: s.level })),
    ...summary.bonuses.map((b) => ({ skillId: b.skillId, level: b.level })),
  ]);
}

export function hitDamage(input: SearchInput, build: Build): number {
  const d = input.damage!;
  return damageOfSummary(input.ix, summarize(build, input.ix), d.weapon, d.settings).hit;
}

/** 기대 대미지와 순위 값(속성 우선도 반영)을 채운다 */
function setDamage(input: SearchInput, h: SearchHit): void {
  const d = input.damage!;
  const r = damageOfSummary(input.ix, summarize(h.build, input.ix), d.weapon, d.settings);
  h.damage = r.hit;
  h.score = r.score;
}

/** 대미지 목표의 순위 값. 속성 우선도가 1 이면 기대 대미지와 같음 */
export const scoreOf = (h: { damage?: number; score?: number }): number => h.score ?? h.damage ?? -Infinity;

const maxLevelOf = (input: SearchInput, n: Need) =>
  n.bonus ? Math.max(0, ...(input.ix.bonus.get(n.skillId)?.thresholds.map((t) => t.level) ?? [])) : (input.ix.skill.get(n.skillId)?.maxLevel ?? 0);

/** 기준 레벨 ref 에서, 조건 줄마다 레벨 1, 2, … 로 올릴 때의 대미지 로그 증가분 */
function levelWeights(input: SearchInput, needs: Need[], ref: Map<string, number>): Map<number, number[]> {
  const di = damageIndex(input.ix);
  const d = input.damage!;
  const out = new Map<number, number[]>();
  needs.forEach((n, i) => {
    const key = di.keyOf.get(n.skillId);
    if (!key || !di.damageSkills.includes(n.skillId)) return;
    const at = (l: number) => {
      const levels = new Map(ref);
      levels.set(key, l);
      return Math.log(Math.max(1e-9, damageFromLevels(di, d.weapon, levels, d.settings).score));
    };
    const maxL = maxLevelOf(input, n);
    const w: number[] = [];
    for (let l = 1; l <= maxL; l++) w.push(at(l) - at(l - 1));
    if (w.some((x) => Math.abs(x) > 1e-7)) out.set(i, w);
  });
  return out;
}

/** 대미지 목표의 조건 줄: 필수 스킬 + 지금 무기·설정에서 대미지를 바꾸는 스킬(레벨 0 이상) */
function damageNeeds(input: SearchInput): { needs: Need[]; initial: Map<string, number> } {
  const di = damageIndex(input.ix);
  const base = needsFor(input);
  const needs: Need[] = [...base];
  const weapon = input.weaponId !== null ? input.ix.weapon.get(input.weaponId) : undefined;
  const initial = new Map<string, number>();
  for (const s of weapon?.skills ?? []) {
    const key = di.keyOf.get(s.skillId);
    if (key) initial.set(key, Math.max(initial.get(key) ?? 0, s.level));
  }
  for (const n of base) {
    const key = di.keyOf.get(n.skillId);
    if (key) initial.set(key, Math.max(initial.get(key) ?? 0, n.level));
  }
  // 효과가 있는지는 다른 대미지 스킬이 모두 최대일 때로 본다 (예: 회심률 0 무기라도 슈퍼회심은 의미 있음)
  const rich = new Map(initial);
  for (const id of di.damageSkills) {
    const s = input.ix.skill.get(id)!;
    const key = di.keyOf.get(id)!;
    const max = s.kind === "set" || s.kind === "group" ? Math.max(0, ...(input.ix.bonus.get(id)?.thresholds.map((t) => t.level) ?? [])) : s.maxLevel;
    rich.set(key, Math.max(rich.get(key) ?? 0, max));
  }
  for (const id of di.damageSkills) {
    if (base.some((n) => n.skillId === id)) continue;
    const s = input.ix.skill.get(id)!;
    const n: Need = { skillId: id, level: 0, bonus: s.kind === "set" || s.kind === "group" };
    if (levelWeights(input, [n], rich).size) needs.push(n);
  }
  return { needs, initial };
}

/** 대미지 목표에서 의미 있는 스킬 id (필수 스킬 포함) */
export function damageRelevantSkills(input: SearchInput): number[] {
  return withResist(input, damageNeeds(input).needs, false).needs.map((n) => n.skillId);
}

/** 무기종 규칙의 "이 중 하나는 꼭" 스킬을 조건 줄로. 사용자가 이 중 하나를 직접 골랐거나 계산에 의미가 없으면(예리도 소모 0%) 빈 목록 */
function oneOfNeeds(input: SearchInput, needs: Need[]): NonNullable<ModelOptions["oneOf"]> {
  const rule = weaponRule(weaponKindOf(input)).oneOf.map((r) => ({ id: skillIdsByName(input.ix, [r.name])[0], level: r.level }));
  if (rule.some((r) => input.required.some((x) => x.skillId === r.id && x.level > 0))) return [];
  return rule.map((r) => ({ index: needs.findIndex((n) => n.skillId === r.id), level: r.level })).filter((r) => r.index >= 0);
}

function searchDamage(input: SearchInput, solve: Solver): SearchOutput {
  const out = searchDamageWith(input, solve, true);
  // 무기 슬롯이 모자라는 등으로 "이 중 하나는 꼭"을 못 맞추면 그 규칙 없이 (사용자가 고른 조건이 먼저)
  return out.status === "ok" ? out : searchDamageWith(input, solve, false);
}

function searchDamageWith(input: SearchInput, solve: Solver, useOneOf: boolean): SearchOutput {
  const started = Date.now();
  const stats: SearchStats = { armor: 0, talismans: 0, decorations: 0, solves: 0, ms: 0 };
  const dn = damageNeeds(input);
  const initial = dn.initial;
  const { needs, resist } = withResist(input, dn.needs, false);
  const oneOf = useOneOf ? oneOfNeeds(input, needs) : [];

  let ref = input.damage!.start ? skillLevelsOf(input, input.damage!.start) : initial;
  let best: SearchHit | null = null;
  let bestWeights: Map<number, number[]> | null = null;
  const seen = new Set<string>();
  for (let iter = 0; iter < (input.damage!.iterations ?? 5); iter++) {
    const weights = levelWeights(input, needs, ref);
    const model = buildModel(input, needs, { levelWeights: weights, resist, oneOf });
    if (!model) break;
    countModel(stats, model);
    const result = solve(model.lp([]), { gap: DAMAGE_GAP });
    stats.solves++;
    if (result.status !== "Optimal") break;
    const hit = toBuild(input, model, result.values);
    setDamage(input, hit);
    if (input.resist) hit.resist = hitResist(input, hit.build);
    if (!best || scoreOf(hit) > scoreOf(best) + 1e-9) {
      best = hit;
      bestWeights = weights;
    }
    const key = JSON.stringify(hit.build);
    if (seen.has(key)) break;
    seen.add(key);
    ref = skillLevelsOf(input, hit.build);
  }
  if (!best) return { status: "infeasible", hits: [], stats: { ...stats, ms: Date.now() - started } };

  // 마지막 가치로 여러 방어구 조합을 뽑아 정확한 대미지로 다시 줄 세움
  const limit = input.limit ?? 5;
  const hits: SearchHit[] = [best];
  if (limit > 1) {
    const model = buildModel(input, needs, { levelWeights: bestWeights!, resist, oneOf })!;
    const armorKey = (h: SearchHit) => ARMOR_PARTS.map((p) => h.build.armor[p]?.pieceId).join();
    for (const h of collect(input, model, limit, solve, stats, DAMAGE_GAP)) {
      setDamage(input, h);
      const same = hits.findIndex((x) => armorKey(x) === armorKey(h));
      if (same < 0) hits.push(h);
      else if (scoreOf(h) > scoreOf(hits[same]) + 1e-9) hits[same] = h;
    }
  }
  for (const h of hits) {
    if (fillSpareSlots(input.ix, h.build)) setDamage(input, h);
  }
  hits.sort((a, b) => scoreOf(b) - scoreOf(a) || b.spareSlots - a.spareSlots || b.defense - a.defense);
  stats.ms = Date.now() - started;
  return { status: "ok", hits: hits.slice(0, limit), stats };
}

// ---------------- 추가 가능한 스킬 ----------------

export type ExtraSkill = {
  skillId: number;
  /** 지금 조건에서 지정한 레벨 (없으면 0) */
  current: number;
  /** 다른 조건을 지키면서 올릴 수 있는 최고 레벨. current 보다 낮으면 그만큼 낮춰야 다른 조건과 함께 맞출 수 있다 */
  best: number;
};

/**
 * 스킬마다, 다른 조건을 모두 지키면서 낼 수 있는 최고 레벨.
 * - 고르지 않은 스킬·덜 올린 스킬: 더 올릴 수 있으면 best > current
 * - 고른 스킬인데 조건 전체가 불가능할 때: 그 스킬만 낮추면 되면 best < current
 * onProgress(끝낸 수, 전체, 지금까지 찾은 것)
 */
export function extraSkills(given: SearchInput, solve: Solver, onProgress?: (done: number, total: number, found: ExtraSkill[]) => void): ExtraSkill[] {
  const input = settleRules(given, solve);
  const { ix } = input;
  const base = needsFor(input);
  const sources = new Set<number>();
  for (const p of ix.data.armor) {
    for (const s of p.skills) sources.add(s.skillId);
    for (const b of p.bonusSkills) sources.add(b);
  }
  for (const d of ix.data.decorations) for (const s of d.skills) sources.add(s.skillId);
  for (const t of input.talismans) for (const s of t.skills) sources.add(s.skillId);
  if (input.includeCrafted !== false) for (const c of ix.data.charms) for (const s of c.skills) sources.add(s.skillId);

  const targets = [...sources]
    .map((id) => ix.skill.get(id))
    .filter((s): s is NonNullable<typeof s> => !!s)
    .filter((s) => base.some((n) => n.skillId === s.id) || s.maxLevel > 0)
    .sort((a, b) => a.name.ko.localeCompare(b.name.ko, "ko"));

  const found: ExtraSkill[] = [];
  targets.forEach((skill, done) => {
    const bonus = skill.kind === "set" || skill.kind === "group";
    const current = base.find((n) => n.skillId === skill.id)?.level ?? 0;
    const needs = [...base.filter((n) => n.skillId !== skill.id), { skillId: skill.id, level: 0, bonus }];
    const model = buildModel(input, needs, { objectiveNeed: needs.length - 1 });
    if (model) {
      const result = solve(model.lp([]));
      if (result.status === "Optimal") {
        const weapon = input.weaponId !== null ? ix.weapon.get(input.weaponId) : undefined;
        let best: number;
        const value = Math.round(objectiveValue(model, needs.length - 1, result.values, needs, input));
        if (bonus) {
          const pieces = value + (weapon?.gogmaArtian && [input.weaponBonus?.set, input.weaponBonus?.group].includes(skill.id) ? 1 : 0);
          best = Math.max(0, ...(ix.bonus.get(skill.id)?.thresholds.filter((t) => pieces >= t.pieces).map((t) => t.level) ?? []));
        } else {
          const have = sum((weapon?.skills ?? []).filter((s) => s.skillId === skill.id).map((s) => s.level));
          best = Math.min(skill.maxLevel, value + have);
        }
        if (best !== current) found.push({ skillId: skill.id, current, best });
      }
    }
    onProgress?.(done + 1, targets.length, found);
  });
  return found;
}

/** 조건 줄의 값 (풀이 결과로 다시 계산) */
function objectiveValue(model: Model, index: number, values: Record<string, number>, needs: Need[], input: SearchInput): number {
  const n = needs[index];
  let total = 0;
  for (const part of ARMOR_PARTS) for (const c of model.armor.get(part)!) total += c.contrib[index] * (values[c.name] ?? 0);
  for (const c of model.talismans) total += c.contrib[index] * (values[c.name] ?? 0);
  if (!n.bonus) {
    for (const d of model.decorations) {
      total += sum(d.skills.filter((s) => s.skillId === n.skillId).map((s) => s.level)) * Math.round(values[`d${d.id}`] ?? 0);
    }
  }
  void input;
  return total;
}

// ---------------- 필요 호석 역탐색 ----------------

export type NeededTalisman = {
  /** 이 레벨 이상 */
  skills: SkillLevel[];
  /** 이 슬롯 이상 */
  slots: { kind: SlotKind; size: number }[];
  /** 그런 호석이 나올 수 있는 레어도와 틀의 수 */
  rarities: { rarity: number; templates: number }[];
  /** 그 호석을 넣었을 때의 빌드 하나 */
  hit: SearchHit;
};

export type NeededOutput = {
  /** 호석 없이도 되면 true */
  noTalismanNeeded: boolean;
  /** 지금 가진 호석(과 제작 호석)으로 되면 true */
  ownedWorks: boolean;
  options: NeededTalisman[];
  candidates: number;
};

/** 호석 얻기 어려운 정도의 대략값: 스킬 레벨 합이 가장 크게, 그다음 슬롯 */
const talismanStrength = (skills: SkillLevel[], slots: { kind: SlotKind; size: number }[]) =>
  10 * sum(skills.map((s) => s.level)) + sum(slots.map((s) => (s.kind === "weapon" ? 3 : s.size)));

/** 생성표에서, 원하는 스킬만 놓고 본 가상 호석들 (스킬·레벨·슬롯이 같은 것은 하나로) */
export function virtualTalismans(px: PoolIndex, skillIds: number[]): VirtualTalisman[] {
  const want = new Set(skillIds);
  const out = new Map<string, VirtualTalisman>();
  for (const t of px.pool.templates) {
    const options = t.groups.map((g) => {
      const list: (SkillLevel | null)[] = [null];
      if (g === 0) return list;
      for (const [skillId, levels] of px.groups.get(g) ?? []) if (want.has(skillId)) for (const level of levels) list.push({ skillId, level });
      return list;
    });
    const walk = (p: number, chosen: SkillLevel[]) => {
      if (p === options.length) {
        const skills = [...chosen].sort((a, b) => a.skillId - b.skillId);
        const key = JSON.stringify([skills, t.slots]);
        if (!out.has(key)) out.set(key, { skills, slots: t.slots, strength: talismanStrength(skills, t.slots) });
        return;
      }
      for (const o of options[p]) {
        if (o && chosen.some((c) => c.skillId === o.skillId)) continue;
        walk(p + 1, o ? [...chosen, o] : chosen);
      }
    };
    walk(0, []);
  }
  return [...out.values()];
}

/** v 가 c 를 대신할 수 있는지 (스킬 레벨·슬롯이 모두 같거나 높음) */
function talismanCovers(v: VirtualTalisman, c: VirtualTalisman): boolean {
  return c.skills.every((s) => v.skills.some((x) => x.skillId === s.skillId && x.level >= s.level)) && slotsCover(v.slots, c.slots);
}

/**
 * 이 조건을 맞추려면 호석에 무엇이 붙어야 하나. 얻기 쉬운(약한) 요구부터 최대 limit 개.
 * 방어구·장식주는 자유, 무기는 고정. 보유 호석은 쓰지 않는다 (새로 얻을 호석을 찾는 것이므로).
 */
export function neededTalismans(given: SearchInput, px: PoolIndex, solve: Solver, limit = 6): NeededOutput {
  if (hasYielding(given)) {
    const kept = neededTalismans({ ...given, yielding: "keep" }, px, solve, limit);
    return kept.noTalismanNeeded || kept.options.length ? kept : neededTalismans({ ...given, yielding: "skip" }, px, solve, limit);
  }
  const input = given;
  const needs = needsFor(input);
  const none = search({ ...input, talismans: [], includeCrafted: false, limit: 1 }, solve);
  const owned = search({ ...input, limit: 1 }, solve);
  let pool = virtualTalismans(
    px,
    needs.filter((n) => !n.bonus).map((n) => n.skillId),
  ).filter((v) => v.skills.length > 0 || v.slots.length > 0);
  const out: NeededOutput = { noTalismanNeeded: none.status === "ok", ownedWorks: owned.status === "ok", options: [], candidates: pool.length };
  if (out.noTalismanNeeded) return out;

  while (out.options.length < limit && pool.length) {
    const model = buildModel(input, needs, { virtual: pool });
    if (!model) break;
    const result = solve(model.lp([]));
    if (result.status !== "Optimal") break;
    const index = model.talismans.findIndex((c) => (result.values[c.name] ?? 0) > 0.5);
    const chosen = pool[index];
    if (!chosen) break;
    out.options.push({
      skills: chosen.skills,
      slots: chosen.slots,
      rarities: rarityForRequirement(px, chosen.skills, chosen.slots),
      hit: toBuild(input, model, result.values),
    });
    pool = pool.filter((v) => !talismanCovers(v, chosen));
  }
  return out;
}

