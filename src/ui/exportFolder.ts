// 내보낸 세팅 파일을 어디에 둘지.
// PC 의 Chrome·Edge 는 폴더를 한 번 골라 두면 다음부터 그 폴더에 바로 저장한다 (File System Access API).
// 고른 폴더는 IndexedDB 에 기억한다. 안 되는 브라우저(폰·Firefox·Safari)나 폴더를 안 골랐으면 평소처럼 내려받기.

type Permission = "granted" | "denied" | "prompt";
type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: "readwrite" }) => Promise<Permission>;
  requestPermission?: (o: { mode: "readwrite" }) => Promise<Permission>;
};
type PickerWindow = Window & { showDirectoryPicker?: (o?: { id?: string; mode?: "readwrite"; startIn?: string }) => Promise<DirHandle> };

const DB = "wildssim-files";
const STORE = "handles";
const KEY = "exportFolder";

export function canPickFolder(): boolean {
  return typeof window !== "undefined" && typeof (window as PickerWindow).showDirectoryPicker === "function" && typeof indexedDB !== "undefined";
}

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    d.close();
  }
}

export async function savedFolder(): Promise<DirHandle | null> {
  if (!canPickFolder()) return null;
  try {
    return ((await tx("readonly", (s) => s.get(KEY))) as DirHandle | undefined) ?? null;
  } catch {
    return null;
  }
}

/** 폴더를 고르게 하고 기억한다. 취소하면 null */
export async function pickFolder(): Promise<DirHandle | null> {
  const w = window as PickerWindow;
  if (!w.showDirectoryPicker) return null;
  try {
    const dir = await w.showDirectoryPicker({ id: "wildssim-export", mode: "readwrite", startIn: "documents" });
    await tx("readwrite", (s) => s.put(dir, KEY));
    return dir;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return null;
    throw e;
  }
}

export async function forgetFolder(): Promise<void> {
  try {
    await tx("readwrite", (s) => s.delete(KEY));
  } catch {
    // 지울 게 없으면 그만
  }
}

/** 고른 폴더에 쓴다. 권한을 다시 물어야 하면 (버튼을 누른 직후라) 브라우저가 한 번 묻는다 */
export async function writeToFolder(dir: DirHandle, name: string, text: string): Promise<void> {
  const opts = { mode: "readwrite" as const };
  let perm: Permission = (await dir.queryPermission?.(opts)) ?? "granted";
  if (perm !== "granted") perm = (await dir.requestPermission?.(opts)) ?? "denied";
  if (perm !== "granted") throw new Error("폴더에 저장할 권한을 받지 못했어요");
  const file = await dir.getFileHandle(name, { create: true });
  const out = await file.createWritable();
  await out.write(text);
  await out.close();
}

export function downloadText(name: string, text: string): void {
  const blob = new Blob([text], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
