// 저장한 세팅 (빌더에서 만든 장비 조합을 이름 붙여 보관하고, 즐겨찾기로 위에 고정한다).
// 세팅은 그 헌터의 호석·아티아 무기를 쓰므로 프로필마다 따로 보인다.

import type { Build, GameIndex } from "./build.ts";
import { newId } from "./profile.ts";

export type SavedBuild = {
  id: string;
  /** 어느 헌터 프로필에서 저장했는지 */
  profileId: string;
  name: string;
  favorite: boolean;
  build: Build;
  savedAt: string;
  /** 이름·즐겨찾기 말고 장비를 다시 덮어쓴 시각 */
  updatedAt?: string;
  /** 이름·즐겨찾기를 포함해 마지막으로 바꾼 시각 (컴퓨터 사이 동기화에서 최근 것을 고르는 기준) */
  touchedAt?: string;
};

export const SAVED_NAME_MAX = 40;

export function cleanSavedName(name: string): string {
  return name.trim().replace(/\s+/g, " ").slice(0, SAVED_NAME_MAX);
}

/** 이름을 비워 두면 무기 이름으로 짓는다. 같은 이름이 있으면 번호를 붙인다 */
export function defaultSavedName(build: Build, ix: GameIndex, taken: SavedBuild[]): string {
  const weapon = build.weaponId !== null ? ix.weapon.get(build.weaponId)?.name.ko : undefined;
  return uniqueSavedName(weapon ? `${weapon} 세팅` : "내 세팅", taken);
}

export function uniqueSavedName(name: string, taken: SavedBuild[]): string {
  const names = new Set(taken.map((s) => s.name));
  if (!names.has(name)) return name;
  for (let n = 2; ; n++) {
    const candidate = `${name.slice(0, SAVED_NAME_MAX - 4)} ${n}`;
    if (!names.has(candidate)) return candidate;
  }
}

export function addSaved(list: SavedBuild[], profileId: string, build: Build, name: string, ix: GameIndex): { list: SavedBuild[]; saved: SavedBuild } {
  const mine = list.filter((s) => s.profileId === profileId);
  const clean = cleanSavedName(name);
  const saved: SavedBuild = {
    id: newId(),
    profileId,
    name: clean ? uniqueSavedName(clean, mine) : defaultSavedName(build, ix, mine),
    favorite: false,
    build: structuredClone(build),
    savedAt: new Date().toISOString(),
  };
  return { list: [...list, saved], saved };
}

/** 저장한 세팅의 장비를 지금 빌더 장비로 바꾼다 (이름·즐겨찾기는 그대로) */
export function overwriteSaved(list: SavedBuild[], id: string, build: Build): SavedBuild[] {
  return list.map((s) => {
    if (s.id !== id) return s;
    const now = new Date().toISOString();
    return { ...s, build: structuredClone(build), updatedAt: now, touchedAt: now };
  });
}

export function renameSaved(list: SavedBuild[], id: string, name: string): SavedBuild[] {
  const target = list.find((s) => s.id === id);
  const clean = cleanSavedName(name);
  if (!target || !clean || clean === target.name) return list;
  const others = list.filter((s) => s.profileId === target.profileId && s.id !== id);
  return list.map((s) => (s.id === id ? { ...s, name: uniqueSavedName(clean, others), touchedAt: new Date().toISOString() } : s));
}

export function toggleFavorite(list: SavedBuild[], id: string): SavedBuild[] {
  return list.map((s) => (s.id === id ? { ...s, favorite: !s.favorite, touchedAt: new Date().toISOString() } : s));
}

export function removeSaved(list: SavedBuild[], id: string): SavedBuild[] {
  return list.filter((s) => s.id !== id);
}

/** 이 헌터의 세팅만, 즐겨찾기 먼저, 그다음 최근에 저장·수정한 순 */
export function savedForProfile(list: SavedBuild[], profileId: string, favoritesOnly = false): SavedBuild[] {
  const time = (s: SavedBuild) => s.updatedAt ?? s.savedAt;
  return list
    .filter((s) => s.profileId === profileId && (!favoritesOnly || s.favorite))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || time(b).localeCompare(time(a)));
}

/** 저장소 값이 깨졌을 때 쓸 수 있는 것만 남긴다 */
export function repairSaved(raw: unknown): SavedBuild[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (s): s is SavedBuild =>
      !!s && typeof s === "object" && typeof s.id === "string" && typeof s.profileId === "string" &&
      typeof s.name === "string" && !!s.build && typeof s.build === "object" && "armor" in s.build,
  ).map((s) => ({ ...s, favorite: !!s.favorite, savedAt: typeof s.savedAt === "string" ? s.savedAt : new Date(0).toISOString() }));
}

/** 지금 빌더 장비가 저장한 세팅과 같은지 (같으면 "저장됨"으로 보여 준다) */
export function sameBuild(a: Build, b: Build): boolean {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

function normalize(b: Build) {
  const armor = Object.fromEntries(
    Object.entries(b.armor)
      .filter(([, eq]) => eq)
      .sort(([x], [y]) => x.localeCompare(y))
      .map(([part, eq]) => [part, { pieceId: eq!.pieceId, decorations: trimNulls(eq!.decorations) }]),
  );
  const t = b.talisman;
  const talisman = !t ? null : t.kind === "crafted" ? { c: t.charmId } : { o: t.talisman, d: trimNulls(t.decorations) };
  return { w: b.weaponId, a: b.artianUid ?? null, wd: trimNulls(b.weaponDecorations), armor, talisman };
}

function trimNulls(d: (number | null)[]) {
  const out = [...d];
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}
