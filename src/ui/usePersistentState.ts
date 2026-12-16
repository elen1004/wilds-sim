import { useEffect, useState } from "react";

/** localStorage 에 저장되는 상태. 저장된 값이 깨져 있으면 기본값을 쓴다. */
export function usePersistentState<T>(key: string, initial: () => T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved ? (JSON.parse(saved) as T) : initial();
    } catch {
      return initial();
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // 저장 공간이 없거나 막혀 있으면 이번 세션에서만 유지
    }
  }, [key, value]);
  return [value, setValue] as const;
}
