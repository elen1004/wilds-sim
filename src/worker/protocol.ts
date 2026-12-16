// 화면 ↔ 탐색 Worker 메시지

import type { GameData } from "../data/schema.ts";
import type { ExtraSkill, SearchInput, SearchOutput } from "../core/search.ts";

/** ix 는 Worker 가 가지고 있으니 빼고 보낸다 */
export type SearchRequestInput = Omit<SearchInput, "ix">;

export type WorkerRequest =
  | { type: "init"; data: GameData }
  | { type: "search"; id: number; input: SearchRequestInput }
  | { type: "extra"; id: number; input: SearchRequestInput };

export type WorkerResponse =
  | { type: "ready" }
  | { type: "search"; id: number; output: SearchOutput }
  | { type: "extraProgress"; id: number; done: number; total: number; found: ExtraSkill[] }
  | { type: "extra"; id: number; found: ExtraSkill[] }
  | { type: "error"; id: number; message: string };
