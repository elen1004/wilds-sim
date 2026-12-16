// 스킬 레벨별 수치: 게임 데이터 추출본 MHWS-in-json 의 SkillData 표 (talisman-pool.ts 가 같이 받음).
// 한 줄 = 스킬 하나의 한 레벨, _value = 수치 4개. 뜻은 스킬마다 다르고 src/core/damage.ts 가 해석한다.
//   예) 공격 Lv5 = [104, 9, 0, 0] → 공격력 1.04배 + 9,  간파 Lv3 = [12, 0, 0, 0] → 회심률 +12%
// 시리즈 스킬은 _SkillLv 가 부위 수(2·4), 그룹 스킬은 3 이라서, 작은 것부터 앱의 레벨 1·2 로 맞춘다.

import type { SkillParams } from "../src/data/schema.ts";
import { enumField, rows } from "./talisman-pool.ts";

/** skillByGameId: MHDB gameId → 앱 스킬 id. 결과: 앱 스킬 id → 수치 */
export async function buildSkillParams(skillByGameId: Map<number, number>): Promise<{ params: Map<number, SkillParams>; warnings: string[] }> {
  const warnings: string[] = [];
  const byGame = new Map<number, { key: string; levels: { lv: number; values: number[] }[] }>();
  for (const r of await rows("SkillData")) {
    const skill = enumField(r._skillId);
    if (skill.value === 0) continue;
    const entry = byGame.get(skill.value) ?? { key: skill.name, levels: [] };
    entry.levels.push({ lv: Number(r._SkillLv), values: (r._value as number[]).map(Number) });
    byGame.set(skill.value, entry);
  }
  const params = new Map<number, SkillParams>();
  for (const [gameId, e] of byGame) {
    const id = skillByGameId.get(gameId);
    if (id === undefined) {
      warnings.push(`스킬 수치 ${e.key}(${gameId}) 가 MHDB 에 없음`);
      continue;
    }
    params.set(id, { key: e.key, values: e.levels.sort((a, b) => a.lv - b.lv).map((l) => l.values) });
  }
  return { params, warnings };
}
