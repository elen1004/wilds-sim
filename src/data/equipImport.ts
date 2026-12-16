// 게임 내보내기 파일(talismans.json version 2)의 아티아 무기·한계돌파 방어구 → 프로필 값
// 장비 상자 값의 뜻은 exporter/DUMP-NOTES.md 참고.

import type { ElementType, OwnedArtian } from "../core/profile.ts";
import { ELEMENT_TYPES, newId } from "../core/profile.ts";
import type { ArmorPart, GameData, Weapon, WeaponKind } from "./schema.ts";
import type { ImportProblem } from "./talismans.ts";

/** 장비 상자의 무기종 번호 (app.WeaponDef.TYPE) 순서 */
export const GAME_WEAPON_KINDS: WeaponKind[] = [
  "great-sword", "sword-shield", "dual-blades", "long-sword", "hammer", "hunting-horn", "lance",
  "gunlance", "switch-axe", "charge-blade", "insect-glaive", "bow", "heavy-bowgun", "light-bowgun",
];
/** 장비 상자의 방어구 부위 번호 (app.ArmorDef.ARMOR_PARTS) 순서 */
export const GAME_ARMOR_PARTS: ArmorPart[] = ["head", "chest", "arms", "waist", "legs"];

type ExportSkill = { id: number; level?: number | null; nameKo?: string; nameEn?: string };
export type ExportArtian = {
  box: number;
  weaponType: number;
  weaponId: number;
  nameKo?: string;
  attack?: number | null;
  affinity?: number | null;
  element?: string | null;
  elementValue?: number | null;
  slots?: number[];
  skills?: ExportSkill[] | null;
  skillNote?: string | null;
};
export type ExportTranscended = { box: number; series: number; seriesFixed?: number | null; part: number; nameKo?: string };

export type EquipmentImport = {
  artian: OwnedArtian[];
  /** 한계돌파한 방어구 id 중 한계돌파 슬롯이 있는 것(레어도 5·6) */
  transcended: number[];
  /** 게임에서 "+" 표시가 있지만 슬롯이 늘지 않는 방어구 수 (R7·R8 등) */
  transcendedOther: number;
  problems: ImportProblem[];
};

/** 게임 함수는 속성값을 내부 값(MHDB raw 와 같은 단위)으로 준다. 프로필은 장비 화면 값(×10)으로 저장 */
export const ELEMENT_DISPLAY_SCALE = 10;

type Data = Pick<GameData, "weapons" | "armor" | "armorSets" | "skills">;

/**
 * version 2 파일에서 아티아 무기·한계돌파 방어구를 읽는다. version 1 이면 null.
 * previous: 지금 프로필의 아티아 무기. 같은 상자·같은 무기면 uid 를 이어 써서 빌드 연결이 끊기지 않게 한다.
 */
export function importEquipment(raw: unknown, data: Data, previous: OwnedArtian[] = []): EquipmentImport | null {
  const r = raw as { version?: number; artian?: ExportArtian[]; transcended?: ExportTranscended[] } | null;
  if (!r || (r.version ?? 1) < 2 || !Array.isArray(r.artian) || !Array.isArray(r.transcended)) return null;

  const problems: ImportProblem[] = [];
  const weaponByGame = new Map(data.weapons.filter((w) => w.gameId >= 0).map((w) => [`${w.kind}:${w.gameId}`, w]));
  const r8ByKind = new Map(data.weapons.filter((w) => w.artianR8).map((w) => [w.kind, w]));
  const gogma = data.weapons.filter((w) => w.gogmaArtian);
  // 고마 아티아는 게임에 MHDB 보다 변형이 더 많고(예: 해머 85번), 번호가 다른 무기와 겹치기도 한다.
  // 게임이 준 이름이 다르면 같은 무기종·같은 이름의 고마 아티아로, 그것도 없으면 같은 무기종의 아무 고마 아티아로 대신한다
  // (빌더는 최종 수치·스킬을 프로필 값으로 쓰므로 기본형은 슬롯·시리즈 판정용).
  const findWeapon = (kind: WeaponKind, a: ExportArtian): { weapon: Weapon; standIn: boolean } | null => {
    const byId = weaponByGame.get(`${kind}:${a.weaponId}`);
    if (byId && (!a.nameKo || byId.name.ko === a.nameKo)) return { weapon: byId, standIn: false };
    const sameName = a.nameKo ? gogma.find((w) => w.kind === kind && w.name.ko === a.nameKo) : undefined;
    if (sameName) return { weapon: sameName, standIn: false };
    if (byId && !byId.gogmaArtian) return { weapon: byId, standIn: false }; // 이름이 달라도 일반 무기면 그대로 (건너뜀 대상)
    // 시리즈·그룹 스킬이 붙어 있으면 고마 아티아 (장식주로는 붙지 않음), 없으면 일반 R8 아티아
    const hasBonus = (a.skills ?? []).some((s) => {
      const k = ((s.nameKo ? skillByKo.get(s.nameKo) : undefined) ?? (s.nameEn ? skillByEn.get(s.nameEn.toLowerCase()) : undefined))?.kind;
      return k === "set" || k === "group";
    });
    const anyGogma = hasBonus ? gogma.find((w) => w.kind === kind) : undefined;
    if (anyGogma) return { weapon: anyGogma, standIn: true };
    const r8 = r8ByKind.get(kind);
    return r8 ? { weapon: r8, standIn: false } : null;
  };
  const skillByKo = new Map(data.skills.map((s) => [s.name.ko, s]));
  const skillByEn = new Map(data.skills.map((s) => [s.name.en.toLowerCase(), s]));
  const previousByBox = new Map(previous.filter((a) => a.box !== undefined).map((a) => [`${a.box}:${a.weaponId}`, a]));

  const artian: OwnedArtian[] = [];
  for (const a of r.artian) {
    const kind = GAME_WEAPON_KINDS[a.weaponType];
    const found = kind ? findWeapon(kind, a) : null;
    if (!kind || !found) {
      problems.push({ severity: "error", box: a.box, message: `모르는 아티아 무기: ${a.nameKo ?? `${a.weaponType}/${a.weaponId}`}` });
      continue;
    }
    const { weapon, standIn } = found;
    // MHDB 에 있는 일반(비고마) 아티아는 Ⅰ·Ⅱ 단계뿐이라 빌더 대상이 아님 → R8 이 아니면 건너뜀
    if (!weapon.gogmaArtian && !weapon.artianR8) continue;

    let setSkill: number | null = null;
    let groupSkill: number | null = null;
    if (weapon.gogmaArtian) {
      for (const s of a.skills ?? []) {
        const match = (s.nameKo && skillByKo.get(s.nameKo)) || (s.nameEn && skillByEn.get(s.nameEn.toLowerCase())) || undefined;
        if (match?.kind === "set" && setSkill === null) setSkill = match.id;
        if (match?.kind === "group" && groupSkill === null) groupSkill = match.id;
      }
      if (setSkill === null || groupSkill === null) {
        problems.push({
          severity: "warning",
          box: a.box,
          message: `${weapon.name.ko}: 시리즈·그룹 스킬을 못 읽었어요${a.skillNote ? ` (${a.skillNote})` : ""}. "내 장비"에서 골라 주세요.`,
        });
      }
    }
    const elementType = ELEMENT_TYPES.includes(a.element as ElementType) ? (a.element as ElementType) : null;
    const old = previousByBox.get(`${a.box}:${weapon.id}`);
    artian.push({
      uid: old?.uid ?? newId(),
      weaponId: weapon.id,
      memo: old?.memo || (standIn && a.nameKo ? a.nameKo : ""),
      attack: num(a.attack),
      affinity: num(a.affinity),
      element: elementType && (a.elementValue ?? 0) > 0 ? { type: elementType, value: a.elementValue! * ELEMENT_DISPLAY_SCALE } : null,
      setSkill,
      groupSkill,
      box: a.box,
    });
  }

  const setByGame = new Map(data.armorSets.map((s) => [s.gameId, s]));
  const armorById = new Map(data.armor.map((p) => [p.id, p]));
  const transcended = new Set<number>();
  let transcendedOther = 0;
  for (const t of r.transcended) {
    const set = t.seriesFixed != null ? setByGame.get(t.seriesFixed) : undefined;
    const part = GAME_ARMOR_PARTS[t.part];
    const piece = set?.pieceIds.map((id) => armorById.get(id)).find((p) => p?.part === part);
    if (!piece) {
      problems.push({ severity: "warning", box: t.box, message: `모르는 한계돌파 방어구: ${t.nameKo ?? `시리즈 ${t.series} 부위 ${t.part}`}` });
      continue;
    }
    if (piece.transcendSlots) transcended.add(piece.id);
    else transcendedOther++;
  }

  return { artian, transcended: [...transcended].sort((a, b) => a - b), transcendedOther, problems };
}

function num(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
