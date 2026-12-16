// 탐색 Worker 를 하나 띄워 두고 요청을 보낸다. 화면을 오가도 계속 쓴다 (HiGHS 를 다시 불러오지 않게).

import type { ExtraSkill } from "../core/search.ts";
import type { GameData } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import type { JobResults, JobType, SearchRequestInput, WeaponRankRequest, WorkerRequest, WorkerResponse } from "../worker/protocol.ts";

type Progress = (done: number, total: number, partial?: unknown) => void;
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: Progress };

export class SearchClient {
  private worker: Worker;
  private ready: Promise<void>;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor(data: GameData) {
    this.worker = new Worker(new URL("../worker/searchWorker.ts", import.meta.url), { type: "module" });
    this.ready = new Promise((resolve, reject) => {
      this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const msg = e.data;
        if (msg.type === "ready") return resolve();
        if (msg.type === "error" && msg.id === 0) return reject(new Error(msg.message));
        const p = this.pending.get(msg.id);
        if (!p) return;
        if (msg.type === "progress") return p.onProgress?.(msg.done, msg.total, msg.partial);
        this.pending.delete(msg.id);
        if (msg.type === "error") p.reject(new Error(msg.message));
        else p.resolve(msg.value);
      };
      this.worker.onerror = (e) => reject(new Error(e.message || "탐색기를 불러오지 못함"));
    });
    this.post({ type: "init", data });
  }

  private post(msg: WorkerRequest) {
    this.worker.postMessage(msg);
  }

  run<T extends JobType>(
    type: T,
    input: SearchRequestInput,
    opts: { talisman?: OwnedTalisman; rank?: WeaponRankRequest; onProgress?: Progress } = {},
  ): Promise<JobResults[T]> {
    return this.ready.then(
      () =>
        new Promise<JobResults[T]>((resolve, reject) => {
          const id = this.nextId++;
          this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress: opts.onProgress });
          this.post({ type, id, input, ...(opts.talisman ? { talisman: opts.talisman } : {}), ...(opts.rank ? { rank: opts.rank } : {}) });
        }),
    );
  }

  search(input: SearchRequestInput) {
    return this.run("search", input);
  }

  extraSkills(input: SearchRequestInput, onProgress?: (done: number, total: number, found: ExtraSkill[]) => void) {
    return this.run("extra", input, { onProgress: onProgress && ((d, t, p) => onProgress(d, t, (p as ExtraSkill[]) ?? [])) });
  }

  dispose() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("취소됨"));
    this.pending.clear();
  }
}

let shared: { data: GameData; c: SearchClient } | null = null;

/** 앱 전체에서 하나만 쓰는 탐색 Worker */
export function getSearchClient(data: GameData): SearchClient {
  if (shared?.data !== data) {
    shared?.c.dispose();
    shared = { data, c: new SearchClient(data) };
  }
  return shared.c;
}
