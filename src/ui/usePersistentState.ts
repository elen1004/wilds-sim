import { useEffect, useState } from "react";

/** 동기화가 localStorage 값을 바꿨을 때 (detail: 바뀐 key 목록). 화면이 그 값을 다시 읽는다 */
export const STORAGE_REPLACED = "wildssim:storage-replaced";
/** 화면에서 값을 바꿔 localStorage 에 썼을 때 (detail: key). 동기화가 듣고 파일에 쓴다 */
export const STORAGE_CHANGED = "wildssim:storage-changed";

function read<T>(key: string, initial: () => T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : initial();
  } catch {
    return initial();
  }
}

/** localStorage 에 저장되는 상태. 저장된 값이 깨져 있으면 기본값을 쓴다. */
export function usePersistentState<T>(key: string, initial: () => T) {
  const [value, setValue] = useState<T>(() => read(key, initial));
  useEffect(() => {
    try {
      const text = JSON.stringify(value);
      if (localStorage.getItem(key) === text) return;
      localStorage.setItem(key, text);
      dispatchEvent(new CustomEvent(STORAGE_CHANGED, { detail: key }));
    } catch {
      // 저장 공간이 없거나 막혀 있으면 이번 세션에서만 유지
    }
  }, [key, value]);
  useEffect(() => {
    const onReplaced = (e: Event) => {
      const keys = (e as CustomEvent<string[]>).detail;
      if (!keys.includes(key)) return;
      const saved = localStorage.getItem(key);
      if (saved !== null) setValue(JSON.parse(saved) as T);
    };
    addEventListener(STORAGE_REPLACED, onReplaced);
    return () => removeEventListener(STORAGE_REPLACED, onReplaced);
  }, [key]);
  return [value, setValue] as const;
}
