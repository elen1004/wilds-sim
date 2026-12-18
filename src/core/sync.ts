// 여러 컴퓨터 사이 자동 동기화: 헌터 프로필(호석·아티아 무기·한계돌파)과 저장한 세팅을 한 파일에 담아
// OneDrive·Google Drive 같은 클라우드 폴더에 두고, 컴퓨터마다 읽고 합쳐서 다시 쓴다.
// 이 파일은 합치는 규칙만 담는다 (파일 읽고 쓰기는 ui/sync.ts).
//
// 규칙
// - 같은 id 는 더 최근에 바꾼 쪽이 이긴다 (프로필 updatedAt, 세팅 touchedAt → updatedAt → savedAt).
// - 지운 것은 deleted 에 id 와 지운 시각을 남겨, 다른 컴퓨터에서 다시 살아나지 않게 한다.
//   지운 뒤에 다른 컴퓨터에서 고친 것이면 고친 쪽이 이긴다.
// - 처음 연결할 때(firstLink): 새 컴퓨터에서 자동으로 생긴 빈 "나" 프로필이나, 파일로 따로 옮겨 둔 같은 이름 프로필이
//   두 개로 갈라지지 않게 이름이 같은 프로필을 하나로 합친다.

import type { Profile } from "./profile.ts";
import type { SavedBuild } from "./savedBuilds.ts";
import { repairSaved, sameBuild } from "./savedBuilds.ts";

export const SYNC_FILE_NAME = "wilds-sim-sync.json";

export type SyncData = {
  profiles: Profile[];
  saved: SavedBuild[];
  /** 지운 프로필·세팅 id → 지운 시각 */
  deleted: Record<string, string>;
};

export type SyncFile = {
  format: "wilds-sim-sync";
  version: 1;
  updatedAt: string;
  profiles: Profile[];
  savedBuilds: SavedBuild[];
  deleted: Record<string, string>;
};

export function toSyncFile(d: SyncData, now = new Date()): string {
  const file: SyncFile = {
    format: "wilds-sim-sync",
    version: 1,
    updatedAt: now.toISOString(),
    profiles: d.profiles,
    savedBuilds: d.saved,
    deleted: d.deleted,
  };
  return JSON.stringify(file);
}

export function fromSyncFile(text: string): SyncData {
  const raw = JSON.parse(text) as Partial<SyncFile>;
  if (!raw || raw.format !== "wilds-sim-sync" || raw.version !== 1 || !Array.isArray(raw.profiles)) {
    throw new Error("동기화 파일 형식이 아니에요 (format: wilds-sim-sync, version 1).");
  }
  const profiles = raw.profiles
    .filter((p): p is Profile => !!p && typeof p.id === "string" && typeof p.name === "string")
    .map((p) => ({ ...p, talismans: p.talismans ?? [], artian: p.artian ?? [], transcended: p.transcended ?? [] }));
  const deleted: Record<string, string> = {};
  for (const [id, at] of Object.entries(raw.deleted ?? {})) if (typeof at === "string") deleted[id] = at;
  return { profiles, saved: repairSaved(raw.savedBuilds), deleted };
}

export function savedTime(s: SavedBuild): string {
  return s.touchedAt ?? s.updatedAt ?? s.savedAt;
}

const profileTime = (p: Profile) => p.updatedAt ?? "";

/** 호석·아티아 무기·한계돌파가 하나도 없는 프로필 (새 컴퓨터에서 저절로 생긴 "나") */
export function isBlankProfile(p: Profile): boolean {
  return p.talismans.length === 0 && p.artian.length === 0 && p.transcended.length === 0;
}

function unionById<T extends { id: string }>(a: T[], b: T[], time: (x: T) => string, deleted: Record<string, string>): T[] {
  const out = new Map<string, T>();
  for (const x of a) out.set(x.id, x);
  for (const y of b) {
    const x = out.get(y.id);
    if (!x || time(y) > time(x)) out.set(y.id, y);
  }
  return [...out.values()].filter((x) => !(deleted[x.id] && deleted[x.id] >= time(x)));
}

/** 처음 연결할 때 이 컴퓨터 프로필을 파일 쪽 같은 이름 프로필에 맞춘다 */
function adoptRemoteProfiles(local: SyncData, remote: SyncData): SyncData {
  const remoteIds = new Set(remote.profiles.map((p) => p.id));
  let profiles = [...local.profiles];
  let saved = [...local.saved];
  for (const lp of local.profiles) {
    if (remoteIds.has(lp.id)) continue;
    const rp = remote.profiles.find((p) => p.name === lp.name);
    const mine = saved.filter((s) => s.profileId === lp.id);
    if (rp) {
      // 같은 이름: 하나로 합친다. 빈 쪽은 버리고, 둘 다 내용이 있으면 최근 것을 쓴다
      const keepLocal = !isBlankProfile(lp) && (isBlankProfile(rp) || profileTime(lp) > profileTime(rp));
      profiles = profiles.filter((p) => p.id !== lp.id);
      if (keepLocal) profiles.push({ ...lp, id: rp.id });
      const theirs = remote.saved.filter((s) => s.profileId === rp.id);
      saved = saved
        .filter((s) => s.profileId !== lp.id || !theirs.some((t) => sameBuild(t.build, s.build)))
        .map((s) => (s.profileId === lp.id ? { ...s, profileId: rp.id } : s));
    } else if (isBlankProfile(lp) && mine.length === 0 && remote.profiles.length > 0) {
      profiles = profiles.filter((p) => p.id !== lp.id);
    }
  }
  return { ...local, profiles, saved };
}

/** 이 컴퓨터 값과 동기화 파일 값을 합친다. remote 가 없으면(파일이 아직 없음) 이 컴퓨터 값 그대로 */
export function mergeSync(local: SyncData, remote: SyncData | null, opts: { firstLink?: boolean } = {}): SyncData {
  if (!remote) return local;
  const base = opts.firstLink ? adoptRemoteProfiles(local, remote) : local;
  const deleted: Record<string, string> = { ...remote.deleted };
  for (const [id, at] of Object.entries(base.deleted)) if (!deleted[id] || at > deleted[id]) deleted[id] = at;
  return {
    profiles: unionById(base.profiles, remote.profiles, profileTime, deleted),
    saved: unionById(base.saved, remote.saved, savedTime, deleted),
    deleted,
  };
}

/** 내용이 같은지 (순서는 무시) */
export function sameSyncData(a: SyncData, b: SyncData): boolean {
  const key = (d: SyncData) =>
    JSON.stringify({
      p: [...d.profiles].sort((x, y) => x.id.localeCompare(y.id)),
      s: [...d.saved].sort((x, y) => x.id.localeCompare(y.id)),
      d: Object.keys(d.deleted).sort().map((k) => [k, d.deleted[k]]),
    });
  return key(a) === key(b);
}
