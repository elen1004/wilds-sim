// 탐색은 무거우니 Web Worker 에서 돌린다 (화면이 멈추지 않게).
// 처음에 게임 데이터를 한 번 받고, 이후 탐색·호석 기능 요청을 처리한다.

import wasmUrl from "highs/runtime?url";
import { makeIndex } from "../core/build.ts";
import type { GameIndex } from "../core/build.ts";
import { loadSolver } from "../core/highs.ts";
import type { Solver } from "../core/search.ts";
import { extraSkills, neededTalismans, resistTradeoff, search } from "../core/search.ts";
import { judgeTalisman, rankTalismans } from "../core/talismanTools.ts";
import { rankWeapons } from "../core/weaponRank.ts";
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
    let last = 0;
    const progress = (done: number, total: number, partial?: unknown) => {
      const now = Date.now();
      if (now - last > 150 || done === total) {
        last = now;
        post({ type: "progress", id: msg.id, done, total, partial });
      }
    };
    let value: unknown;
    switch (msg.type) {
      case "search":
        value = search(input, solve);
        break;
      case "extra":
        value = extraSkills(input, solve, progress);
        break;
      case "rank":
        value = rankTalismans(input, solve, progress);
        break;
      case "needed":
        value = neededTalismans(input, ix.pool, solve);
        break;
      case "tradeoff":
        value = resistTradeoff(input, solve, 4, progress);
        break;
      case "weapons":
        if (!msg.rank) throw new Error("무기 순위 설정이 없음");
        value = rankWeapons({ ...input, ...msg.rank }, solve, progress);
        break;
      case "judge":
        if (!msg.talisman) throw new Error("판정할 호석이 없음");
        value = judgeTalisman(input, msg.talisman, solve);
        break;
    }
    post({ type: "result", id: msg.id, value });
  } catch (err) {
    post({ type: "error", id: "id" in msg ? msg.id : 0, message: err instanceof Error ? err.message : String(err) });
  }
};
