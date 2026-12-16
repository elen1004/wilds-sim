// 방어구 한계돌파(초월, Ver.1.040~) 슬롯 규칙. 사용자가 게임에서 확인한 내용 (2026-12-16):
//   슬롯을 큰 것부터 세 자리로 놓고(빈 자리 = 0) 자리별로 +1 한다.
//     레어도 5: 1·2·3번째 자리 +1      예) [2,1] → [3,2,1],  [] → [1,1,1]
//     레어도 6: 1·2번째 자리만 +1       예) [2,1,1] → [3,2,1]
//   이미 3인 자리는 더 못 올리고(슬롯 최대 3), 그 +1은 다른 자리로 넘어가지 않는다.
// 실측 (R6): 미츠네헬름β [3,2]→[3,3], 미츠네암β [3]→[3,1], 미츠네코일β [3,2,1]→[3,3,1],
//            미츠네코일α [2,1]→[3,2], 호벽수헬름β [2,2,1]→[3,3,1]
// 실측 (R5): 블로섬커프스α [1,1,1]→[2,2,2] (빌드 스크린샷, 2레벨 장식주 3개 장착)
//   예전에 둔 "최대치 [3,3,1]" 은 틀렸다: R6 은 셋째 자리가 원래 안 오르므로 R6 실측과 무관했다.
// 규칙으로 안 맞는 부위가 나오면 data/overrides.json 에서 transcendSlots 를 직접 고친다.
// 방어력 상승은 아직 반영하지 않음.

/** 한계돌파 후 자리별 최대 슬롯 크기 (큰 것부터) = 일반 슬롯 최대 3 */
export const TRANSCEND_CAP: readonly number[] = [3, 3, 3];

/** 레어도별로 자리(큰 것부터)마다 더하는 값 */
export const TRANSCEND_BONUS: Readonly<Record<number, readonly number[]>> = {
  5: [1, 1, 1],
  6: [1, 1, 0],
};

export function canTranscend(rarity: number): boolean {
  return rarity in TRANSCEND_BONUS;
}

/** 한계돌파 후 슬롯 (큰 것부터). 한계돌파할 수 없는 레어도면 null */
export function transcendSlots(rarity: number, slots: readonly number[]): number[] | null {
  const bonus = TRANSCEND_BONUS[rarity];
  if (!bonus) return null;
  const sorted = [...slots].sort((a, b) => b - a);
  const result: number[] = [];
  for (let i = 0; i < 3; i++) {
    const before = sorted[i] ?? 0;
    // 최대치는 늘어나는 양에만 적용 (원래 슬롯보다 작아지지는 않음)
    const size = Math.max(before, Math.min(before + bonus[i], TRANSCEND_CAP[i]));
    if (size > 0) result.push(size);
  }
  return result.sort((a, b) => b - a);
}
