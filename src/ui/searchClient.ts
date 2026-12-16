// 탐색 Worker 를 하나 띄워 두고 요청을 보낸다. 새 요청이 오면 이전 요청 결과는 버린다.

import type { ExtraSkill, SearchOutput } from "../core/search.ts";
import type { GameData } from "../data/schema.ts";
import type { SearchRequestInput, WorkerRequest, WorkerResponse } from "../worker/protocol.ts";

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (done: number, total: number, found: ExtraSkill[]) => void;
};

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
        const p = this.pending.get(msg.id);
        if (msg.type === "error" && msg.id === 0) return reject(new Error(msg.message));
        if (!p) return;
        if (msg.type === "extraProgress") return p.onProgress?.(msg.done, msg.total, msg.found);
        this.pending.delete(msg.id);
        if (msg.type === "error") p.reject(new Error(msg.message));
        else if (msg.type === "search") p.resolve(msg.output);
        else p.resolve(msg.found);
      };
      this.worker.onerror = (e) => reject(new Error(e.message || "탐색기를 불러오지 못함"));
    });
    this.send({ type: "init", data });
  }

  private send(msg: WorkerRequest) {
    this.worker.postMessage(msg);
  }

  private request<T>(type: "search" | "extra", input: SearchRequestInput, onProgress?: Pending["onProgress"]): Promise<T> {
    return this.ready.then(
      () =>
        new Promise<T>((resolve, reject) => {
          const id = this.nextId++;
          this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
          this.send({ type, id, input });
        }),
    );
  }

  search(input: SearchRequestInput) {
    return this.request<SearchOutput>("search", input);
  }

  extraSkills(input: SearchRequestInput, onProgress?: Pending["onProgress"]) {
    return this.request<ExtraSkill[]>("extra", input, onProgress);
  }

  dispose() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("취소됨"));
    this.pending.clear();
  }
}
