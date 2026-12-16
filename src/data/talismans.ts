// 게임 내보내기 파일(exporter/ 의 talismans.json, version 1) → 앱의 보유 호석 목록
// 스킬은 이름으로 MHDB 스킬과 맞춘다 (게임 내부 스킬 번호와 MHDB id는 서로 다름).

import type { Skill, SkillLevel } from "./schema.ts";

export type SlotKind = "weapon" | "armor";

export type OwnedTalisman = {
  rarity: number;
  skills: SkillLevel[];
  /** 큰 슬롯부터 */
  slots: { kind: SlotKind; size: number }[];
  favorite: boolean;
  /** 게임 장비 상자 위치 (0부터) */
  box?: number;
};

type ExportSkill = { id: number; level: number; nameKo?: string; nameEn?: string; nameJa?: string };
type ExportTalisman = {
  box: number;
  rarity: number;
  favorite?: boolean;
  skills: ExportSkill[];
  slots: { type: SlotKind; level: number }[];
};
export type TalismanExportV1 = {
  format: "wilds-sim-talismans";
  /** 2: 아티아 무기·한계돌파 방어구 추가 (src/data/equipImport.ts) */
  version: 1 | 2;
  exportedAt?: string;
  talismans: ExportTalisman[];
  crafted: { box: number; amuletType: number; level: number }[];
};

export type ImportProblem = {
  severity: "error" | "warning";
  box: number;
  message: string;
};

export type ImportResult = {
  talismans: OwnedTalisman[];
  craftedCount: number;
  problems: ImportProblem[];
  /** 게임 스킬 번호 → MHDB 스킬 id (확인용) */
  skillMap: Map<number, number>;
};

export function isTalismanExport(raw: unknown): raw is TalismanExportV1 {
  const r = raw as Partial<TalismanExportV1> | null;
  return !!r && r.format === "wilds-sim-talismans" && (r.version === 1 || r.version === 2) && Array.isArray(r.talismans);
}

export function importTalismanExport(raw: unknown, skills: Skill[]): ImportResult {
  if (!isTalismanExport(raw)) {
    throw new Error("호석 내보내기 파일이 아니에요 (format: wilds-sim-talismans, version 1·2 이어야 함).");
  }
  const byKo = new Map(skills.map((s) => [s.name.ko, s]));
  const byEn = new Map(skills.map((s) => [s.name.en.toLowerCase(), s]));
  const problems: ImportProblem[] = [];
  const skillMap = new Map<number, number>();
  const talismans: OwnedTalisman[] = [];

  for (const t of raw.talismans) {
    let broken = false;
    const levels: SkillLevel[] = [];
    for (const s of t.skills) {
      const match = (s.nameKo && byKo.get(s.nameKo)) || (s.nameEn && byEn.get(s.nameEn.toLowerCase())) || undefined;
      if (!match) {
        problems.push({ severity: "error", box: t.box, message: `모르는 스킬: ${s.nameKo ?? s.nameEn ?? "#" + s.id}` });
        broken = true;
        continue;
      }
      const known = skillMap.get(s.id);
      if (known !== undefined && known !== match.id) {
        problems.push({ severity: "error", box: t.box, message: `게임 스킬 #${s.id} 이 서로 다른 스킬로 매칭됨` });
      }
      skillMap.set(s.id, match.id);
      if (s.level < 1 || s.level > match.maxLevel) {
        problems.push({ severity: "error", box: t.box, message: `${match.name.ko} Lv${s.level} (최대 Lv${match.maxLevel})` });
        broken = true;
      }
      if (match.kind !== "armor" && match.kind !== "weapon") {
        problems.push({ severity: "warning", box: t.box, message: `${match.name.ko}: 호석에 붙기 어려운 ${match.kind} 스킬` });
      }
      levels.push({ skillId: match.id, level: s.level });
    }

    const slots = t.slots
      .map((s) => ({ kind: s.type, size: s.level }))
      .sort((a, b) => b.size - a.size || (a.kind === "weapon" ? -1 : 1));
    for (const slot of slots) {
      if (slot.size < 1 || slot.size > 3) {
        problems.push({ severity: "error", box: t.box, message: `슬롯 크기 ${slot.size}` });
        broken = true;
      }
    }
    // 커뮤니티 정보로는 무기 슬롯은 R8에만 붙음. 규칙이 바뀔 수 있으니 경고만.
    if (t.rarity < 8 && slots.some((s) => s.kind === "weapon")) {
      problems.push({ severity: "warning", box: t.box, message: `R${t.rarity} 호석에 무기 슬롯` });
    }

    if (!broken) {
      talismans.push({ rarity: t.rarity, skills: levels, slots, favorite: !!t.favorite, box: t.box });
    }
  }

  return { talismans, craftedCount: raw.crafted?.length ?? 0, problems, skillMap };
}

/** 스킬·레벨·슬롯이 완전히 같은 호석을 하나로 묶는 키 */
export function talismanKey(t: OwnedTalisman): string {
  const skills = [...t.skills].sort((a, b) => a.skillId - b.skillId).map((s) => `${s.skillId}:${s.level}`);
  const slots = t.slots.map((s) => `${s.kind[0]}${s.size}`);
  return `${skills.join(",")}|${slots.join(",")}`;
}
