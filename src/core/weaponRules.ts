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

/**
 * 추천할 때 회심률 상승을 쳐주지 않는 무기. 건랜스 (사용자 2026-12-23: "회심률 상승에 관한 건 다 필요없어").
 * 순위 값에서만 빼고(damage.ts score), 화면에 보여 주는 기대 대미지에는 실제 회심률을 그대로 쓴다.
 */
export const AFFINITY_IGNORED: ReadonlySet<WeaponKind> = new Set<WeaponKind>(["gunlance"]);

/** 회심률·회심 배율만 올리는 스킬 (한국어 이름). 도전자·공세처럼 공격력도 오르는 스킬은 넣지 않는다 */
export const AFFINITY_SKILLS = ["간파", "슈퍼회심", "약점 특효", "혼신", "힘의 해방", "발도술【기】", "회심격【속성】"];

/** 예리도가 있는 근접 무기 */
const SHARP_WEAPONS: ReadonlySet<WeaponKind> = new Set<WeaponKind>([
  "great-sword", "long-sword", "sword-shield", "dual-blades", "hammer", "hunting-horn",
  "lance", "gunlance", "switch-axe", "charge-blade", "insect-glaive",
]);

/** yields: 슬롯이 모자라 다른 조건과 함께 못 넣으면 이 스킬은 빼고 찾는다 */
export type RequiredSkill = { name: string; level: number; yields?: boolean };

export type WeaponRule = {
  /** 탐색할 때 자동으로 넣는 스킬과 최소 레벨 */
  required: RequiredSkill[];
  /** 대미지 추천에서 이 중 하나는 꼭 들어가는 스킬 (원하는 스킬에 이 중 하나를 직접 골랐으면 그걸 따름) */
  oneOf: { name: string; level: number }[];
  /** 이 무기에서는 아무 효과가 없거나 추천에서 값을 쳐주지 않는 스킬 */
  useless: string[];
  /** 장식주끼리 원하는 스킬이 같으면 덤으로 붙어 있길 바라는 스킬 */
  preferred: string[];
};

/**
 * 랜스·건랜스는 공격적인 방어(수세)가 필수 (사용자 2026-12-23. 레벨은 말하지 않아 쓰고 있는 세팅의 3 으로 읽음).
 * 슬롯이 적은 무기(특히 포술·포탄 장전도 필요한 건랜스)에서는 셋을 함께 못 넣을 수 있어 양보한다.
 */
const OFFENSIVE_GUARD: RequiredSkill = { name: "공격적인 방어", level: 3, yields: true };

/** 무기종별 꼭 필요한 스킬 (사용자 규칙 2026-12-18: 나머지 무기는 꼭 필요한 스킬 없음). 다른 무기도 여기에 더하면 된다 */
const REQUIRED: Partial<Record<WeaponKind, RequiredSkill[]>> = {
  "great-sword": [{ name: "집중", level: 3 }],
  hammer: [{ name: "집중", level: 3 }],
  gunlance: [
    { name: "포술", level: 3 },
    { name: "포탄 장전", level: 2 },
    { name: "귀마개", level: 2 }, // 사용자 실전 경험 2026-12-18
    OFFENSIVE_GUARD,
  ],
  lance: [OFFENSIVE_GUARD],
};

/**
 * 무기종별 "이 중 하나는 꼭" 스킬. 쌍검 (사용자 실전 경험 2026-12-23): 흰 예리도가 너무 빨리 닳아서 예리도 유지 스킬이 하나는 있어야 함
 * (고마 아티아 쌍검의 흰 예리도는 데이터로 10~20 뿐).
 */
const ONE_OF: Partial<Record<WeaponKind, { name: string; level: number }[]>> = {
  "dual-blades": [
    { name: "명검", level: 3 },
    { name: "달인의 재주", level: 1 },
    { name: "칼날 연마", level: 3 },
  ],
};

export function weaponRule(kind: WeaponKind | null | undefined): WeaponRule {
  if (!kind) return { required: [], oneOf: [], useless: [], preferred: [] };
  return {
    required: REQUIRED[kind] ?? [],
    oneOf: ONE_OF[kind] ?? [],
    useless: [...(GUARD_WEAPONS.has(kind) ? [] : GUARD_SKILLS), ...(AFFINITY_IGNORED.has(kind) ? AFFINITY_SKILLS : [])],
    preferred: SHARP_WEAPONS.has(kind) ? ["명검", "장인"] : [],
  };
}

/**
 * 대미지 탐색 뒤 남은 방어구 빈 슬롯을 채울 장식주 (앞에서부터, 스킬 최대 레벨까지).
 * 사용자 실전 경험 2026-12-18: 빈 1슬롯은 연찬주 1·지속주 3 이 쓸모 있음 (내열주·적응주 같은 덤은 도움 안 됨).
 */
export const SPARE_SLOT_FILLERS: string[] = ["연찬주【1】", "지속주【1】"];
