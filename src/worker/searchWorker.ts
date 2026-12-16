// 탐색은 무거우니 Web Worker 에서 돌린다 (화면이 멈추지 않게).
// 처음에 게임 데이터를 한 번 받고, 이후 탐색·추가 스킬 요청을 처리한다.

import wasmUrl from "highs/runtime?url";
import { makeIndex } from "../core/build.ts";
import type { GameIndex } from "../core/build.ts";
import { loadSolver } from "../core/highs.ts";
import type { Solver } from "../core/search.ts";
import { extraSkills, search } from "../core/search.ts";
import type { WorkerRequest, WorkerResponse } from "./protocol.ts";

let ix: GameIndex | null = null;
let solverPromise: Promise<Solver> | null = null;

const post = (msg: WorkerResponse) => (self as unknown as Worker).postMessage(msg);

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === "init") {
      ix = makeIndex(msg.data);
      solverPromise ??= loadSolver(wasmUrl);
      await solverPromise;
      post({ type: "ready" });
      return;
    }
    if (!ix || !solverPromise) throw new Error("탐색기가 아직 준비되지 않음");
    const solve = await solverPromise;
    const input = { ...msg.input, ix };
    if (msg.type === "search") {
      post({ type: "search", id: msg.id, output: search(input, solve) });
    } else {
      let last = 0;
      const found = extraSkills(input, solve, (done, total, partial) => {
        const now = Date.now();
        if (now - last > 150 || done === total) {
          last = now;
          post({ type: "extraProgress", id: msg.id, done, total, found: partial });
        }
      });
      post({ type: "extra", id: msg.id, found });
    }
  } catch (err) {
    post({ type: "error", id: "id" in msg ? msg.id : 0, message: err instanceof Error ? err.message : String(err) });
  }
};
