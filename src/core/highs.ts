// HiGHS(WebAssembly MIP 솔버)를 불러와서 search.ts 의 Solver 로 감싼다.
// highs 패키지 타입은 CommonJS 기준이라 NodeNext 에서 기본 내보내기 타입이 어긋난다 → 실행 시 값으로 맞춘다.

import highsModule from "highs";
import type { Solver } from "./search.ts";

type HighsColumn = { Primal: number };
type HighsInstance = {
  solve(lp: string, options?: Record<string, unknown>): { Status: string; Columns: Record<string, HighsColumn> };
};
type Loader = (options?: { locateFile?: (file: string) => string }) => Promise<HighsInstance>;

const loader = ((highsModule as unknown as { default?: Loader }).default ?? highsModule) as unknown as Loader;

/** wasmUrl: 브라우저에서 highs.wasm 주소 (Node 에서는 생략) */
export async function loadSolver(wasmUrl?: string): Promise<Solver> {
  const highs = await loader(wasmUrl ? { locateFile: () => wasmUrl } : undefined);
  return (lp, opts) => {
    const r = highs.solve(lp, { output_flag: false, time_limit: 10, ...(opts?.gap !== undefined ? { mip_rel_gap: opts.gap } : {}) });
    const values: Record<string, number> = {};
    for (const [name, col] of Object.entries(r.Columns ?? {})) values[name] = col.Primal;
    return { status: r.Status, values };
  };
}
