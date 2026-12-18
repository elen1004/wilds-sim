import { useCallback, useMemo } from "react";
import type { OwnedTalisman } from "../data/talismans.ts";
import type { Profile, ProfileStore } from "../core/profile.ts";
import { initialStore, newProfile, repairStore, upsertProfile } from "../core/profile.ts";
import { usePersistentState } from "./usePersistentState.ts";
import { PROFILES_KEY, recordDeletion } from "./sync.ts";

const STORE_KEY = PROFILES_KEY;
/** M1 때 쓰던 호석 목록. 첫 실행 때 "나" 프로필로 옮긴다 (원래 값은 지우지 않음) */
const LEGACY_TALISMANS_KEY = "wildssim.talismans.v1";

function readLegacyTalismans(): OwnedTalisman[] | null {
  try {
    const raw = localStorage.getItem(LEGACY_TALISMANS_KEY);
    return raw ? (JSON.parse(raw) as OwnedTalisman[]) : null;
  } catch {
    return null;
  }
}

/** M1 빌드에서 한계돌파로 체크해 둔 방어구 (첫 프로필에 옮긴다) */
function readLegacyTranscended(): number[] {
  try {
    const build = JSON.parse(localStorage.getItem("wildssim.build.v1") ?? "null") as { armor?: Record<string, { pieceId: number; transcended?: boolean }> } | null;
    return Object.values(build?.armor ?? {}).filter((a) => a?.transcended).map((a) => a.pieceId);
  } catch {
    return [];
  }
}

function firstStore(): ProfileStore {
  const store = initialStore(readLegacyTalismans());
  store.profiles[0].transcended = readLegacyTranscended();
  return store;
}

export type ProfilesApi = ReturnType<typeof useProfiles>;

export function useProfiles() {
  const [rawStore, setRawStore] = usePersistentState<ProfileStore>(STORE_KEY, firstStore);
  const store = useMemo(() => repairStore(rawStore), [rawStore]);
  const active = store.profiles.find((p) => p.id === store.activeId)!;

  const setStore = useCallback((fn: (s: ProfileStore) => ProfileStore) => setRawStore((s) => fn(repairStore(s))), [setRawStore]);

  const updateActive = useCallback(
    (fn: (p: Profile) => Profile) =>
      setStore((s) => ({
        ...s,
        profiles: s.profiles.map((p) => (p.id === s.activeId ? { ...fn(p), updatedAt: new Date().toISOString() } : p)),
      })),
    [setStore],
  );

  return {
    store,
    active,
    updateActive,
    select: (id: string) => setStore((s) => ({ ...s, activeId: id })),
    create: (name: string) => {
      const p = newProfile(name);
      setStore((s) => ({ ...s, profiles: [...s.profiles, p], activeId: p.id }));
    },
    rename: (id: string, name: string) =>
      setStore((s) => ({ ...s, profiles: s.profiles.map((p) => (p.id === id ? { ...p, name: newProfile(name).name, updatedAt: new Date().toISOString() } : p)) })),
    remove: (id: string) => {
      recordDeletion(id);
      setStore((s) => ({ ...s, profiles: s.profiles.filter((p) => p.id !== id) }));
    },
    /** 받은 프로필 저장. replaceId 가 있으면 그 프로필을 덮어쓴다 */
    receive: (incoming: Profile, replaceId: string | null) => setStore((s) => upsertProfile(s, { ...incoming, updatedAt: new Date().toISOString() }, replaceId)),
  };
}
