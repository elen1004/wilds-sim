// 컴퓨터 사이 자동 동기화 (파일 읽고 쓰기·때 맞추기). 합치는 규칙은 core/sync.ts.
// 고른 폴더(OneDrive·Google Drive 안 폴더 권장)에 wilds-sim-sync.json 하나를 두고
// - 사이트를 열 때, 창으로 돌아올 때, 다른 창으로 갈 때 파일을 읽어 합친다
// - 프로필·저장한 세팅이 바뀌면 잠시 뒤 합쳐서 파일에 쓴다
// PC 의 Chrome·Edge 에서만 된다 (File System Access API).

import { useSyncExternalStore } from "react";
import type { ProfileStore } from "../core/profile.ts";
import { repairStore } from "../core/profile.ts";
import { repairSaved } from "../core/savedBuilds.ts";
import type { SyncData } from "../core/sync.ts";
import { SYNC_FILE_NAME, fromSyncFile, mergeSync, sameSyncData, toSyncFile } from "../core/sync.ts";
import type { DirHandle } from "./exportFolder.ts";
import { canPickFolder, folderPermission, forgetHandle, loadHandle, pickHandle, readFromFolder, writeToFolder } from "./exportFolder.ts";
import { STORAGE_CHANGED, STORAGE_REPLACED } from "./usePersistentState.ts";

export const PROFILES_KEY = "wildssim.profiles.v1";
export const SAVED_KEY = "wildssim.savedBuilds.v1";
const META_KEY = "wildssim.sync.v1";
const HANDLE_KEY = "syncFolder";
const SYNCED_KEYS = [PROFILES_KEY, SAVED_KEY];
const DEBOUNCE_MS = 1500;

type Meta = { deleted: Record<string, string>; lastSync?: string; hideHint?: boolean };

export type SyncStatus = {
  state: "unsupported" | "loading" | "off" | "needs-permission" | "syncing" | "ok" | "error";
  folder?: string;
  lastSync?: string;
  message?: string;
};

function readMeta(): Meta {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY) ?? "null") as Meta | null;
    return { deleted: m?.deleted ?? {}, lastSync: m?.lastSync, hideHint: m?.hideHint };
  } catch {
    return { deleted: {} };
  }
}

function writeMeta(fn: (m: Meta) => Meta) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(fn(readMeta())));
  } catch {
    // 저장 공간이 막혀 있으면 그만
  }
}

/** 프로필·세팅을 지울 때 불러서, 다른 컴퓨터에서 다시 살아나지 않게 한다 */
export function recordDeletion(id: string) {
  writeMeta((m) => ({ ...m, deleted: { ...m.deleted, [id]: new Date().toISOString() } }));
}

export function hideSyncHint() {
  writeMeta((m) => ({ ...m, hideHint: true }));
  set({});
}
export const syncHintHidden = () => readMeta().hideHint === true;

// ---- 상태 알림 ----
let status: SyncStatus = { state: canPickFolder() ? "loading" : "unsupported" };
const listeners = new Set<() => void>();
function set(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
}
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}

// ---- 동기화 ----
let dir: DirHandle | null = null;
let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function readLocal(): { data: SyncData; store: ProfileStore | null; raw: string } {
  const p = localStorage.getItem(PROFILES_KEY);
  const s = localStorage.getItem(SAVED_KEY);
  let store: ProfileStore | null = null;
  try {
    store = p ? (JSON.parse(p) as ProfileStore) : null;
  } catch {
    store = null;
  }
  let saved: unknown = [];
  try {
    saved = s ? JSON.parse(s) : [];
  } catch {
    saved = [];
  }
  const profiles = store ? repairStore(store).profiles : [];
  return { data: { profiles, saved: repairSaved(saved), deleted: readMeta().deleted }, store, raw: `${p}\n${s}` };
}

export async function syncNow(): Promise<void> {
  if (!dir) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    if ((await folderPermission(dir, false)) !== "granted") {
      set({ state: "needs-permission" });
      return;
    }
    set({ state: "syncing", message: undefined });
    const remoteText = await readFromFolder(dir, SYNC_FILE_NAME);
    let remote: SyncData | null = null;
    if (remoteText !== null) {
      try {
        remote = fromSyncFile(remoteText);
      } catch (e) {
        // 망가진 파일을 덮어쓰지 않는다
        set({ state: "error", message: `동기화 파일을 읽지 못했어요: ${e instanceof Error ? e.message : String(e)}` });
        return;
      }
    }
    const local = readLocal();
    const meta = readMeta();
    const merged = mergeSync(local.data, remote, { firstLink: !meta.lastSync });

    // 파일을 읽는 사이 화면에서 또 바꿨으면 이번 것은 버리고 다시
    if (readLocal().raw !== local.raw) {
      again = true;
      return;
    }
    if (!sameSyncData(merged, local.data)) {
      const store = repairStore({ version: 1, activeId: local.store?.activeId ?? "", profiles: merged.profiles });
      localStorage.setItem(PROFILES_KEY, JSON.stringify(store));
      localStorage.setItem(SAVED_KEY, JSON.stringify(merged.saved));
      dispatchEvent(new CustomEvent(STORAGE_REPLACED, { detail: SYNCED_KEYS }));
    }
    if (!remote || !sameSyncData(merged, remote)) await writeToFolder(dir, SYNC_FILE_NAME, toSyncFile(merged));
    const now = new Date().toISOString();
    writeMeta((m) => ({ ...m, deleted: merged.deleted, lastSync: now }));
    set({ state: "ok", lastSync: now });
  } catch (e) {
    set({ state: "error", message: `동기화하지 못했어요: ${e instanceof Error ? e.message : String(e)}` });
  } finally {
    running = false;
    if (again) {
      again = false;
      schedule();
    }
  }
}

function schedule(ms = DEBOUNCE_MS) {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), ms);
}

let started = false;
/** 사이트를 열 때 한 번. 기억해 둔 폴더가 있고 권한이 남아 있으면 바로 맞춘다 */
export async function startSync(): Promise<void> {
  if (started || !canPickFolder()) return;
  started = true;
  addEventListener(STORAGE_CHANGED, (e) => {
    if (dir && SYNCED_KEYS.includes((e as CustomEvent<string>).detail)) schedule();
  });
  document.addEventListener("visibilitychange", () => {
    if (!dir) return;
    if (document.visibilityState === "visible") schedule(0);
    else void syncNow(); // 다른 창·컴퓨터로 가기 전에 바로 쓴다
  });
  dir = await loadHandle(HANDLE_KEY);
  if (!dir) {
    set({ state: "off" });
    return;
  }
  set({ folder: dir.name, lastSync: readMeta().lastSync });
  await syncNow();
}

/** 동기화 폴더 고르기 (버튼에서). 새 폴더면 처음 연결로 보고 같은 이름 프로필을 합친다 */
export async function connectSync(): Promise<void> {
  try {
    const picked = await pickHandle(HANDLE_KEY, "wildssim-sync");
    if (!picked) return;
    dir = picked;
    writeMeta((m) => ({ ...m, lastSync: undefined }));
    set({ folder: picked.name, lastSync: undefined, message: undefined });
    await folderPermission(picked, true);
    await syncNow();
  } catch (e) {
    set({ state: "error", message: `이 폴더는 고를 수 없어요 (${e instanceof Error ? e.message : String(e)}). 그 안에 새 폴더(예: WildsSim)를 만들어 골라 보세요.` });
  }
}

/** 브라우저를 다시 켜서 권한이 풀렸을 때 (버튼에서) */
export async function reconnectSync(): Promise<void> {
  if (!dir) return;
  await folderPermission(dir, true);
  await syncNow();
}

export async function disconnectSync(): Promise<void> {
  clearTimeout(timer);
  dir = null;
  await forgetHandle(HANDLE_KEY);
  writeMeta((m) => ({ ...m, lastSync: undefined }));
  set({ state: "off", folder: undefined, lastSync: undefined, message: undefined });
}
