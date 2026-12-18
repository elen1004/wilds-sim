// 무기종별로 꼭 필요한 스킬·아무 효과가 없는 스킬·같은 값이면 고를 스킬 (사용자 경험 규칙, 2026-12-18).
// 탐색은 required 를 자동으로 조건에 넣고, useless 스킬은 대미지 가치를 0으로 보며,
// 장식주가 원하는 스킬을 똑같이 줄 때는 덤으로 붙는 스킬이 preferred 인 것을 고르고 useless 인 것은 피한다.

import type { WeaponKind } from "../data/schema.ts";

/** 가드할 수 있는 무기. 나머지(해머·슬래시액스·태도·쌍검·수렵피리·조충곤·활·라이트보우건)는 가드 관련 스킬이 효과 없음 */
export const GUARD_WEAPONS: ReadonlySet<WeaponKind> = new Set<WeaponKind>([
  "great-sword", "sword-shield", "lance", "gunlance", "charge-blade", "heavy-bowgun",
]);

/** 가드할 때만 효과가 있는 스킬 (한국어 이름) */
const GUARD_SKILLS = ["공격적인 방어", "가드 성능", "가드 강화"];

/** 예리도가 있는 근접 무기 */
const SHARP_WEAPONS: ReadonlySet<WeaponKind> = new Set<WeaponKind>([
  "great-sword", "long-sword", "sword-shield", "dual-blades", "hammer", "hunting-horn",
  "lance", "gunlance", "switch-axe", "charge-blade", "insect-glaive",
]);

export type WeaponRule = {
  /** 탐색할 때 자동으로 넣는 스킬과 최소 레벨 */
  required: { name: string; level: number }[];
  /** 이 무기에서는 아무 효과가 없는 스킬 */
  useless: string[];
  /** 장식주끼리 원하는 스킬이 같으면 덤으로 붙어 있길 바라는 스킬 */
  preferred: string[];
};

/** 무기종별 꼭 필요한 스킬 (사용자 규칙 2026-12-18: 나머지 무기는 꼭 필요한 스킬 없음). 다른 무기도 여기에 더하면 된다 */
const REQUIRED: Partial<Record<WeaponKind, { name: string; level: number }[]>> = {
  "great-sword": [{ name: "집중", level: 3 }],
  hammer: [{ name: "집중", level: 3 }],
  gunlance: [
    { name: "포술", level: 3 },
    { name: "포탄 장전", level: 2 },
  ],
};

export function weaponRule(kind: WeaponKind | null | undefined): WeaponRule {
  if (!kind) return { required: [], useless: [], preferred: [] };
  return {
    required: REQUIRED[kind] ?? [],
    useless: GUARD_WEAPONS.has(kind) ? [] : GUARD_SKILLS,
    preferred: SHARP_WEAPONS.has(kind) ? ["명검", "장인"] : [],
  };
}
