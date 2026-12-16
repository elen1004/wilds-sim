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
//
// 문제를 작게 만들려고, 원하는 스킬·슬롯·방어력이 모두 같거나 낮은(지배되는) 방어구·호석은 미리 뺀다.
// 결과는 build.ts 의 summarize() 로 다시 계산해서 조건을 만족하는지 확인한다.

import type { ArmorPart, ArmorPiece, Decoration, SkillLevel } from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import type { OwnedTalisman, SlotKind } from "../data/talismans.ts";
import type { Build, DecoList, GameIndex, WeaponBonus } from "./build.ts";
import { armorSlots, summarize } from "./build.ts";
import type { PoolIndex } from "./talismanPool.ts";
import { rarityForRequirement, slotsCover } from "./talismanPool.ts";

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
  /** 제작 호석도 후보로 (기본 true) */
  includeCrafted?: boolean;
  /** 결과 개수 (기본 5) */
  limit?: number;
};

export type SearchHit = {
  build: Build;
  /** 남는 슬롯 크기 합 (무기·방어구·호석) */
  spareSlots: number;
  defense: number;
};

export type SearchOutput =
  | { status: "ok"; hits: SearchHit[]; stats: SearchStats }
  | { status: "infeasible"; hits: []; stats: SearchStats };

export type SearchStats = { armor: number; talismans: number; decorations: number; solves: number; ms: number };

/** LP 텍스트를 풀어서 변수 값을 돌려주는 함수 (브라우저는 Web Worker 의 HiGHS, 테스트는 Node 의 HiGHS) */
export type Solver = (lp: string) => { status: string; values: Record<string, number> };

// ---------------- 후보 ----------------

type Candidate = {
  name: string;
  /** 관련 스킬·시리즈별 기여 (needs 순서) */
  contrib: number[];
  armorSlots: number[];
  weaponSlots: number[];
  defense: number;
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
};

export type VirtualTalisman = { skills: SkillLevel[]; slots: { kind: SlotKind; size: number }[]; strength: number };

function needsFor(input: SearchInput): Need[] {
  const { ix } = input;
  const out: Need[] = [];
  for (const r of input.required) {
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
  const armor = new Map<ArmorPart, ArmorCandidate[]>();
  for (const part of ARMOR_PARTS) {
    const fixedId = input.fixed?.[part];
    const pieces = ix.data.armor.filter((p) => p.part === part && (fixedId !== undefined ? p.id === fixedId : !excluded.has(p.id)));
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
  const decorations = ix.data.decorations.filter((d) => d.skills.some((s) => needSkills.has(s.skillId)));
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
      const th = rule?.thresholds.find((t) => t.level >= n.level)?.pieces ?? 99;
      const rhs = th - have;
      const body = parts.filter(Boolean).join(" ");
      needBodies[i] = body;
      rows.push(`need${i}: ${body || `0 ${allArmor[0].name}`} >= ${rhs}`);
      return;
    }
    have = sum(weaponSkills.filter((s) => s.skillId === n.skillId).map((s) => s.level));
    for (const d of decorations) parts.push(term(sum(d.skills.filter((s) => s.skillId === n.skillId).map((s) => s.level)), `d${d.id}`));
    const body = parts.filter(Boolean).join(" ");
    needBodies[i] = body;
    rows.push(`need${i}: ${body || `0 ${allArmor[0].name}`} >= ${n.level - have}`);
  });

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
  obj.push(...usageObj);
  const objective =
    (objectiveNeed !== undefined ? needBodies[objectiveNeed] : obj.filter(Boolean).join(" ")) || `0 ${allArmor[0].name}`;

  const binaries = [...allArmor.map((c) => c.name), ...talismans.map((c) => c.name)];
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

/** 결과 빌드가 조건을 만족하는지 빌더 계산으로 확인. 문제 목록(없으면 빈 배열) */
export function checkHit(input: SearchInput, hit: SearchHit): string[] {
  const summary = summarize(hit.build, input.ix);
  const problems = [...summary.problems];
  for (const r of needsFor(input)) {
    const level = r.bonus
      ? (summary.bonuses.find((b) => b.skillId === r.skillId)?.level ?? 0)
      : (summary.skills.find((s) => s.skillId === r.skillId)?.level ?? 0);
    if (level < r.level) problems.push(`${input.ix.skill.get(r.skillId)?.name.ko} Lv${level} < ${r.level}`);
  }
  return problems;
}

// ---------------- 탐색 ----------------

export function search(input: SearchInput, solve: Solver): SearchOutput {
  const started = Date.now();
  const needs = needsFor(input);
  const model = buildModel(input, needs);
  const stats: SearchStats = { armor: 0, talismans: 0, decorations: 0, solves: 0, ms: 0 };
  if (!model) return { status: "infeasible", hits: [], stats: { ...stats, ms: Date.now() - started } };
  stats.armor = sum(ARMOR_PARTS.map((p) => model.armor.get(p)!.length));
  stats.talismans = model.talismans.length;
  stats.decorations = model.decorations.length;

  const hits: SearchHit[] = [];
  const cuts: string[] = [];
  const limit = input.limit ?? 5;
  while (hits.length < limit) {
    const result = solve(model.lp(cuts));
    stats.solves++;
    if (result.status !== "Optimal") break;
    const hit = toBuild(input, model, result.values);
    hits.push(hit);
    // 같은 방어구 조합은 다시 나오지 않게 (호석만 바꾼 결과는 의미가 적어서)
    const chosen = ARMOR_PARTS.map((p) => model.armor.get(p)!.find((c) => (result.values[c.name] ?? 0) > 0.5)!.name);
    cuts.push(`${chosen.map((n) => `+ 1 ${n}`).join(" ")} <= ${chosen.length - 1}`);
  }
  stats.ms = Date.now() - started;
  hits.sort((a, b) => b.spareSlots - a.spareSlots || b.defense - a.defense);
  return hits.length ? { status: "ok", hits, stats } : { status: "infeasible", hits: [], stats };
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
export function extraSkills(input: SearchInput, solve: Solver, onProgress?: (done: number, total: number, found: ExtraSkill[]) => void): ExtraSkill[] {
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
export function neededTalismans(input: SearchInput, px: PoolIndex, solve: Solver, limit = 6): NeededOutput {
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

