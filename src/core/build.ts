// 장비 조합 하나의 스킬·시리즈/그룹 스킬·슬롯을 계산한다 (M1 수동 빌더, 이후 탐색 결과 검증에도 사용).

import type {
  ArmorPart, ArmorPiece, ArmorSet, CraftedCharm, Decoration, GameData, PieceBonus, Skill,
  SkillKind, SkillLevel, Weapon,
} from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import type { OwnedTalisman, SlotKind } from "../data/talismans.ts";
import type { PoolIndex } from "./talismanPool.ts";
import { makePoolIndex } from "./talismanPool.ts";

/** 슬롯 순서(큰 것부터)대로 끼운 장식주 id. 빈 슬롯은 null */
export type DecoList = (number | null)[];

export type EquippedArmor = { pieceId: number; transcended: boolean; decorations: DecoList };

export type TalismanChoice =
  | { kind: "crafted"; charmId: number }
  | { kind: "owned"; talisman: OwnedTalisman; decorations: DecoList };

/** 고마 아티아 무기에 붙은 시리즈·그룹 스킬 (무기가 1부위로 센다) */
export type WeaponBonus = { set: number | null; group: number | null };

export type Build = {
  weaponId: number | null;
  weaponDecorations: DecoList;
  /** 고마 아티아 무기일 때만. 예전에 저장된 빌드에는 없을 수 있음 */
  weaponBonus?: WeaponBonus;
  /** 프로필의 아티아 무기에서 골랐으면 그 무기 uid (표시용, 계산은 weaponId·weaponBonus 로) */
  artianUid?: string;
  armor: Partial<Record<ArmorPart, EquippedArmor>>;
  talisman: TalismanChoice | null;
};

export const emptyBuild = (): Build => ({ weaponId: null, weaponDecorations: [], armor: {}, talisman: null });

export type GameIndex = {
  data: GameData;
  skill: Map<number, Skill>;
  armor: Map<number, ArmorPiece>;
  armorSet: Map<number, ArmorSet>;
  decoration: Map<number, Decoration>;
  charm: Map<number, CraftedCharm>;
  weapon: Map<number, Weapon>;
  /** 시리즈/그룹 스킬 id → 발동 조건 */
  bonus: Map<number, PieceBonus>;
  /** 감정 호석 생성표 */
  pool: PoolIndex;
};

export function makeIndex(data: GameData): GameIndex {
  const byId = <T extends { id: number }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
  const bonus = new Map<number, PieceBonus>();
  for (const s of data.armorSets) {
    for (const b of [s.setBonus, s.groupBonus]) if (b && !bonus.has(b.skillId)) bonus.set(b.skillId, b);
  }
  return {
    data,
    skill: byId(data.skills),
    armor: byId(data.armor),
    armorSet: byId(data.armorSets),
    decoration: byId(data.decorations),
    charm: byId(data.charms),
    weapon: byId(data.weapons),
    bonus,
    pool: makePoolIndex(data.talismanPool),
  };
}

// ---- 결과 ----

export type SkillTotal = {
  skillId: number;
  kind: SkillKind;
  /** 모든 출처의 합 (최대 레벨을 넘을 수 있음) */
  points: number;
  /** 실제 발동 레벨 = min(points, maxLevel) */
  level: number;
  maxLevel: number;
  sources: { label: string; points: number }[];
};

export type BonusStatus = {
  skillId: number;
  kind: "set" | "group";
  pieces: number;
  /** 발동 레벨 (0 = 미발동) */
  level: number;
  /** 다음 단계까지 필요한 부위 수 (없으면 null) */
  nextAt: number | null;
  contributors: string[];
};

export type SlotInfo = {
  owner: string;
  index: number;
  kind: SlotKind;
  size: number;
  decorationId: number | null;
  problem: string | null;
};

export type BuildSummary = {
  skills: SkillTotal[];
  bonuses: BonusStatus[];
  slots: SlotInfo[];
  defense: { base: number; max: number };
  resistances: { fire: number; water: number; ice: number; thunder: number; dragon: number };
  problems: string[];
};

export const PART_LABEL: Record<ArmorPart, string> = {
  head: "머리", chest: "몸통", arms: "팔", waist: "허리", legs: "다리",
};

/** 방어구 한 부위의 실제 슬롯 (한계돌파 반영) */
export function armorSlots(piece: ArmorPiece, transcended: boolean): number[] {
  return transcended && piece.transcendSlots ? piece.transcendSlots : piece.slots;
}

/** 장식주가 슬롯에 들어가는지. 문제가 없으면 null */
export function decorationProblem(deco: Decoration | undefined, slotKind: SlotKind, slotSize: number): string | null {
  if (!deco) return "없는 장식주";
  if (deco.kind !== slotKind) return `${deco.kind === "weapon" ? "무기" : "방어구"}용 장식주는 ${slotKind === "weapon" ? "무기" : "방어구"} 슬롯에 못 넣음`;
  if (deco.slot > slotSize) return `${deco.slot}레벨 장식주는 ${slotSize}레벨 슬롯에 안 들어감`;
  return null;
}

export function summarize(build: Build, ix: GameIndex): BuildSummary {
  const points = new Map<number, { points: number; sources: { label: string; points: number }[] }>();
  const problems: string[] = [];
  const slots: SlotInfo[] = [];
  const bonusPieces = new Map<number, string[]>();
  const defense = { base: 0, max: 0 };
  const resistances = { fire: 0, water: 0, ice: 0, thunder: 0, dragon: 0 };

  const add = (levels: SkillLevel[], label: string) => {
    for (const l of levels) {
      const entry = points.get(l.skillId) ?? { points: 0, sources: [] };
      entry.points += l.level;
      entry.sources.push({ label, points: l.level });
      points.set(l.skillId, entry);
    }
  };

  const fillSlots = (owner: string, kinds: { kind: SlotKind; size: number }[], decos: DecoList) => {
    if (decos.length > kinds.length && decos.slice(kinds.length).some((d) => d !== null)) {
      problems.push(`${owner}: 슬롯보다 장식주가 많음`);
    }
    kinds.forEach((slot, index) => {
      const decorationId = decos[index] ?? null;
      let problem: string | null = null;
      if (decorationId !== null) {
        const deco = ix.decoration.get(decorationId);
        problem = decorationProblem(deco, slot.kind, slot.size);
        if (problem) problems.push(`${owner} ${index + 1}번 슬롯: ${problem}`);
        else if (deco) add(deco.skills, `${deco.name.ko} (${owner})`);
      }
      slots.push({ owner, index, kind: slot.kind, size: slot.size, decorationId, problem });
    });
  };

  // 무기
  if (build.weaponId !== null) {
    const w = ix.weapon.get(build.weaponId);
    if (!w) problems.push(`없는 무기 ${build.weaponId}`);
    else {
      add(w.skills, `무기 ${w.name.ko}`);
      defense.base += w.defenseBonus;
      defense.max += w.defenseBonus;
      fillSlots("무기", w.slots.map((size) => ({ kind: "weapon" as const, size })), build.weaponDecorations);
      const wb = build.weaponBonus;
      if (wb && (wb.set !== null || wb.group !== null)) {
        if (!w.gogmaArtian) problems.push(`${w.name.ko} 는 고마 아티아 무기가 아니라 시리즈·그룹 스킬이 붙지 않음`);
        else {
          for (const [skillId, kind] of [[wb.set, "set"], [wb.group, "group"]] as const) {
            if (skillId === null) continue;
            const s = ix.skill.get(skillId);
            if (!s || s.kind !== kind || !ix.bonus.has(skillId)) {
              problems.push(`무기의 ${kind === "set" ? "시리즈" : "그룹"} 스킬이 올바르지 않음 (${s?.name.ko ?? skillId})`);
              continue;
            }
            bonusPieces.set(skillId, [...(bonusPieces.get(skillId) ?? []), `무기 ${w.name.ko}`]);
          }
        }
      }
    }
  }

  // 방어구
  for (const part of ARMOR_PARTS) {
    const eq = build.armor[part];
    if (!eq) continue;
    const piece = ix.armor.get(eq.pieceId);
    if (!piece) {
      problems.push(`없는 방어구 ${eq.pieceId}`);
      continue;
    }
    if (piece.part !== part) problems.push(`${piece.name.ko} 는 ${PART_LABEL[piece.part]} 방어구`);
    if (eq.transcended && !piece.transcendSlots) problems.push(`${piece.name.ko} 는 한계돌파 불가 (레어도 ${piece.rarity})`);
    add(piece.skills, piece.name.ko);
    defense.base += piece.defense.base;
    defense.max += piece.defense.max;
    for (const k of Object.keys(resistances) as (keyof typeof resistances)[]) resistances[k] += piece.resistances[k];
    for (const skillId of piece.bonusSkills) {
      bonusPieces.set(skillId, [...(bonusPieces.get(skillId) ?? []), piece.name.ko]);
    }
    fillSlots(PART_LABEL[part], armorSlots(piece, eq.transcended).map((size) => ({ kind: "armor" as const, size })), eq.decorations);
  }

  // 호석
  const t = build.talisman;
  if (t?.kind === "crafted") {
    const charm = ix.charm.get(t.charmId);
    if (!charm) problems.push(`없는 호석 ${t.charmId}`);
    else add(charm.skills, charm.name.ko);
  } else if (t?.kind === "owned") {
    add(t.talisman.skills, `감정 호석 R${t.talisman.rarity}`);
    fillSlots("호석", t.talisman.slots, t.decorations);
  }

  const skills: SkillTotal[] = [];
  for (const [skillId, entry] of points) {
    const s = ix.skill.get(skillId);
    if (!s) {
      problems.push(`없는 스킬 ${skillId}`);
      continue;
    }
    if (s.kind === "set" || s.kind === "group") continue; // 부위 수로 계산
    skills.push({ skillId, kind: s.kind, points: entry.points, level: Math.min(entry.points, s.maxLevel), maxLevel: s.maxLevel, sources: entry.sources });
  }
  skills.sort((a, b) => b.level - a.level || a.skillId - b.skillId);

  const bonuses: BonusStatus[] = [];
  for (const [skillId, contributors] of bonusPieces) {
    const rule = ix.bonus.get(skillId);
    const s = ix.skill.get(skillId);
    if (!rule || !s) continue;
    const pieces = contributors.length;
    const reached = rule.thresholds.filter((th) => pieces >= th.pieces);
    const next = rule.thresholds.find((th) => pieces < th.pieces);
    bonuses.push({
      skillId,
      kind: s.kind === "set" ? "set" : "group",
      pieces,
      level: reached.length ? reached[reached.length - 1].level : 0,
      nextAt: next ? next.pieces : null,
      contributors,
    });
  }
  bonuses.sort((a, b) => b.level - a.level || b.pieces - a.pieces);

  return { skills, bonuses, slots, defense, resistances, problems };
}
