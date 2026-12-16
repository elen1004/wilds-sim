// 화면 ↔ 탐색 Worker 메시지

import type { GameData } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import type { ExtraSkill, NeededOutput, SearchInput, SearchOutput, TradeoffPoint } from "../core/search.ts";
import type { Ranking, Verdict } from "../core/talismanTools.ts";
import type { DamageSettings } from "../core/damage.ts";
import type { WeaponRankOptions, WeaponRanking } from "../core/weaponRank.ts";

/** ix 는 Worker 가 가지고 있으니 빼고 보낸다 */
export type SearchRequestInput = Omit<SearchInput, "ix">;

/** 요청 종류별 결과 */
export type JobResults = {
  search: SearchOutput;
  extra: ExtraSkill[];
  rank: Ranking;
  needed: NeededOutput;
  judge: Verdict;
  tradeoff: TradeoffPoint[];
  weapons: WeaponRanking;
};

/** 무기별 최대 대미지 순위 요청의 추가 설정 */
export type WeaponRankRequest = { settings: DamageSettings; weapons: WeaponRankOptions };
export type JobType = keyof JobResults;

export type WorkerRequest =
  | { type: "init"; data: GameData }
  | { type: JobType; id: number; input: SearchRequestInput; talisman?: OwnedTalisman; rank?: WeaponRankRequest };

export type WorkerResponse =
  | { type: "ready" }
  | { type: "result"; id: number; value: unknown }
  | { type: "progress"; id: number; done: number; total: number; partial?: unknown }
  | { type: "error"; id: number; message: string };
