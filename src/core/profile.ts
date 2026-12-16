// 헌터 프로필 = 한 사람(나 또는 친구)이 가진 장비.
// 장식주는 전부 있다고 보고, 일반 무기·방어구도 전부 있다고 본다.
// 사람마다 다른 것만 저장한다: 감정 호석, 아티아 무기, 한계돌파한 방어구.

import type { GameIndex } from "./build.ts";
import { possibleRarities } from "./talismanPool.ts";
import type { OwnedTalisman } from "../data/talismans.ts";

/** 속성·상태이상 종류 (MHDB specials.type 과 같은 이름) */
export const ELEMENT_TYPES = ["fire", "water", "thunder", "ice", "dragon", "poison", "paralysis", "sleep", "blastblight"] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

/** 보유한 아티아·고마 아티아 무기. 수치는 게임 장비 화면의 최종값 */
export type OwnedArtian = {
  uid: string;
  /** 고마 아티아 기본형(MHDB) id 또는 앱이 만든 R8 아티아 대표 무기 id */
  weaponId: number;
  /** 구분용 메모 (예: "불 회심형") */
  memo: string;
  attack: number | null;
  affinity: number | null;
  element: { type: ElementType; value: number } | null;
  /** 고마 아티아만: 무작위로 붙은 시리즈·그룹 스킬 */
  setSkill: number | null;
  groupSkill: number | null;
  /** 게임에서 가져온 무기면 장비 상자 위치 (다시 가져올 때 바꿔 끼우는 기준). 직접 입력은 없음 */
  box?: number;
};

export type Profile = {
  id: string;
  name: string;
  talismans: OwnedTalisman[];
  artian: OwnedArtian[];
  /** 한계돌파한 방어구 id (레어도 5·6만 의미 있음) */
  transcended: number[];
  updatedAt: string;
  /** 친구 링크·파일로 받은 프로필이면 받은 시각 */
  receivedAt?: string;
};

export type ProfileStore = { version: 1; activeId: string; profiles: Profile[] };

export const PROFILE_NAME_MAX = 30;

export function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function newProfile(name: string, talismans: OwnedTalisman[] = []): Profile {
  return { id: newId(), name: cleanName(name), talismans, artian: [], transcended: [], updatedAt: new Date().toISOString() };
}

export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, PROFILE_NAME_MAX) || "이름 없음";
}

export function newArtian(weaponId: number): OwnedArtian {
  return { uid: newId(), weaponId, memo: "", attack: null, affinity: null, element: null, setSkill: null, groupSkill: null };
}

/** 저장된 값이 없으면 기존(M1) 호석 목록으로 첫 프로필을 만든다 */
export function initialStore(legacyTalismans: OwnedTalisman[] | null): ProfileStore {
  const first = newProfile("나", legacyTalismans ?? []);
  return { version: 1, activeId: first.id, profiles: [first] };
}

/** 저장소 값이 깨졌거나 비었을 때 쓸 수 있게 고친다 */
export function repairStore(store: ProfileStore): ProfileStore {
  const profiles = store.profiles.filter((p) => p && typeof p.id === "string").map((p) => ({
    ...p,
    talismans: p.talismans ?? [],
    artian: p.artian ?? [],
    transcended: p.transcended ?? [],
  }));
  if (profiles.length === 0) return initialStore(null);
  const activeId = profiles.some((p) => p.id === store.activeId) ? store.activeId : profiles[0].id;
  return { version: 1, activeId, profiles };
}

/** 이미 있는 이름이면 뒤에 번호를 붙인다: 나 → 나 2 */
export function uniqueName(name: string, profiles: Profile[]): string {
  const taken = new Set(profiles.map((p) => p.name));
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) {
    const candidate = `${name.slice(0, PROFILE_NAME_MAX - 3)} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** replaceId 가 있으면 그 프로필을 바꾸고, 없으면 (이름이 겹치지 않게) 추가한다. 받은 프로필은 활성화. */
export function upsertProfile(store: ProfileStore, incoming: Profile, replaceId: string | null): ProfileStore {
  const profiles = replaceId
    ? store.profiles.map((p) => (p.id === replaceId ? { ...incoming, id: replaceId } : p))
    : [...store.profiles, { ...incoming, name: uniqueName(incoming.name, store.profiles) }];
  return { ...store, profiles, activeId: replaceId ?? incoming.id };
}

/** 프로필 내용 검사. 오류가 있으면 문장으로 돌려준다 */
export function profileProblems(p: Profile, ix: GameIndex): string[] {
  const problems: string[] = [];
  const name = (id: number) => ix.skill.get(id)?.name.ko ?? `#${id}`;
  let notInPool = 0;
  for (const t of p.talismans) {
    const label = `호석 R${t.rarity} ${t.skills.map((s) => `${name(s.skillId)} Lv${s.level}`).join(" / ") || "스킬 없음"}`;
    const own: string[] = [];
    if (!(t.rarity >= 1 && t.rarity <= 8)) own.push(`레어도 ${t.rarity}`);
    for (const s of t.skills) {
      const skill = ix.skill.get(s.skillId);
      if (!skill) own.push(`모르는 스킬 #${s.skillId}`);
      else if (!(s.level >= 1 && s.level <= skill.maxLevel)) own.push(`${skill.name.ko} 최대 Lv${skill.maxLevel}`);
    }
    if (new Set(t.skills.map((s) => s.skillId)).size !== t.skills.length) own.push("같은 스킬이 두 번");
    if (t.skills.length > 3 || t.slots.length > 3) own.push("스킬·슬롯은 3개까지");
    if (t.slots.some((x) => !(x.size >= 1 && x.size <= 3))) own.push("슬롯 크기는 1~3");
    if (own.length) problems.push(`${label}: ${own.join(", ")}`);
    else if (!possibleRarities(ix.pool, t).includes(t.rarity)) notInPool++;
  }
  // 생성표와 다른 호석은 오류라기보다 입력 실수일 수 있어서 개수만 (호석 탭 "호석 정리"에서 목록을 볼 수 있음)
  if (notInPool) problems.push(`감정 호석 생성표에 없는 조합(또는 레어도)의 호석 ${notInPool}개 — 입력 실수일 수 있어요`);
  for (const a of p.artian) {
    const w = ix.weapon.get(a.weaponId);
    if (!w || !(w.gogmaArtian || w.artianR8)) problems.push(`아티아 무기가 아닌 무기 #${a.weaponId}`);
    for (const id of [a.setSkill, a.groupSkill]) if (id !== null && !ix.bonus.has(id)) problems.push(`무기에 모르는 시리즈·그룹 스킬 #${id}`);
  }
  for (const id of p.transcended) if (!ix.armor.get(id)?.transcendSlots) problems.push(`한계돌파할 수 없는 방어구 #${id}`);
  return problems;
}

/** 아티아 무기의 이름 (목록 표시용) */
export function artianLabel(a: OwnedArtian, ix: GameIndex): string {
  const w = ix.weapon.get(a.weaponId);
  const base = w ? (w.gogmaArtian ? `${w.name.ko} (고마 아티아)` : w.name.ko) : `무기 #${a.weaponId}`;
  const skills = [a.setSkill, a.groupSkill].filter((x): x is number => x !== null).map((id) => ix.skill.get(id)?.name.ko ?? "?");
  return [base, a.memo, skills.join(" · ")].filter(Boolean).join(" — ");
}
