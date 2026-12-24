// M4 기대 대미지 (근접 무기).
//
// 스킬 수치는 게임 데이터(SkillData, Skill.params)에서 읽고, 여기서는 수치 4개의 뜻만 정한다.
// 공식 (한 번 때릴 때의 기댓값, 모든 값은 표시값이 아닌 실제값):
//   물리 = (무기 공격력 × 배율들 + 더하기들) × 예리도 물리 보정 × 회심 기댓값
//   회심 기댓값 = 회심률 ≥ 0 이면 1 + 회심률 × (회심 배율 − 1), 음수면 1 − |회심률| × 0.25
//   속성 = (무기 속성값 × 배율 + 더하기) × 예리도 속성 보정   (회심격【속성】이 있을 때만 회심을 탐)
//   1타 대미지 = 물리 × 모션값/100 × 물리 육질/100 + 속성 × 기술별 속성 배율 × 속성 육질/100
//   기술별 속성 배율 = 게임 기술 데이터의 _StatusAttrRate (랜스 찌르기 1.2 등). 평균 모션값에 맞춰 무기종별 평균을 쓴다
//   건랜스 포격 = 공격력 × 포술 배율 (회심·슈퍼회심·예리도·육질을 타지 않음. 사용자 경험 규칙 2026-12-18)
//   건랜스 1타 = (1 − 포격 비중) × 위 1타 + 포격 비중 × 포격 1발 (포격 1발은 회심 없는 평균 1타 크기로 맞춤)
// 조건부 스킬은 "가동률"(0~1)만큼 효과를 평균낸다 (예: 도전자 50% → 공격력 +20 × 0.5).
// 확실한 수치를 못 구한 스킬(속성 변환·쇄인자격 등)은 계산에 넣지 않고 따로 알려 준다.

import type { Sharpness, SkillLevel, Weapon, WeaponKind } from "../data/schema.ts";
import type { BuildSummary, GameIndex } from "./build.ts";
import type { ElementType } from "./profile.ts";
import { AFFINITY_IGNORED, GUARD_WEAPONS } from "./weaponRules.ts";

// ---------------- 설정 ----------------

export type SharpColor = keyof Sharpness;
export const SHARP_COLORS: SharpColor[] = ["red", "orange", "yellow", "green", "blue", "white", "purple"];
export const SHARP_KO: Record<SharpColor, string> = {
  red: "빨강", orange: "주황", yellow: "노랑", green: "초록", blue: "파랑", white: "하양", purple: "보라",
};
const RAW_SHARP: Record<SharpColor, number> = { red: 0.5, orange: 0.75, yellow: 1, green: 1.05, blue: 1.2, white: 1.32, purple: 1.39 };
/** 포격 크기를 맞출 때 기준으로 삼는 포술 배율 (포술 3) */
const SHELL_REF_MUL = 1.3;
const ELEMENT_SHARP: Record<SharpColor, number> = { red: 0.25, orange: 0.5, yellow: 0.75, green: 1, blue: 1.0625, white: 1.15, purple: 1.25 };

/** 무기종별 평균 모션값 (가정치, 설정에서 바꿀 수 있음). 물리와 속성의 비중을 정한다 */
export const DEFAULT_MOTION: Record<WeaponKind, number> = {
  "great-sword": 90, "long-sword": 35, "sword-shield": 20, "dual-blades": 15, hammer: 45, "hunting-horn": 40,
  lance: 30, gunlance: 30, "switch-axe": 35, "charge-blade": 35, "insect-glaive": 25, bow: 15, "light-bowgun": 15, "heavy-bowgun": 20,
};
/**
 * 무기종별 "모션값 1당 속성 배율" ×100 (게임 기술 데이터 Σ_StatusAttrRate ÷ Σ모션값, scripts/element-rate.ts, MHWS-in-json 5556cc2).
 * 평균 속성 배율 = 이 값 × 평균 모션값/100. 쌍검처럼 약하게 여러 번 때리는 무기일수록 크다 = 속성이 유리하다.
 * 랜스만 예외: 단순 합은 2.49 지만 실전 대미지 대부분이 속성 배율 1.2~1.4 인 찌르기라서 (사용자 실측 2026-12-23) 모션값 30 에서 약 1.15 가 되게 올린 추정치.
 * 활·보우건은 아직 못 셈 → 없으면 속성 배율 1.
 */
export const ELEMENT_PER_MOTION: Partial<Record<WeaponKind, number>> = {
  "great-sword": 1.39, "sword-shield": 3.61, "dual-blades": 5.27, "long-sword": 3.37, hammer: 1.95, "hunting-horn": 2.28,
  lance: 3.83, gunlance: 3.3, "switch-axe": 2.19, "charge-blade": 2.98, "insect-glaive": 3.82,
};

/** 평균 속성 배율. 직접 넣은 값 > 무기종 데이터 × 모션값 > 1 */
export function elementRateOf(settings: DamageSettings, kind: WeaponKind): number {
  if (settings.elementRate != null) return settings.elementRate;
  const per = ELEMENT_PER_MOTION[kind];
  return per === undefined ? 1 : (per * (settings.motion ?? DEFAULT_MOTION[kind])) / 100;
}

/**
 * 무기종별 기본 "포격 비중" (전체 대미지 중 포격 몫, 가정치). 건랜스만 0.6 (수련장 풀콤보 실측 포격 몫 56~58%, 2026-12-18).
 * 포격은 공격력만 타고 회심·슈퍼회심의 영향을 받지 않아서(사용자 경험 규칙 2026-12-18),
 * 비중이 클수록 혼신·간파 같은 회심 스킬보다 역습·공격적인 방어·완전 충전·앙심 같은 공격력 스킬이 유리해진다.
 */
export const DEFAULT_SHELL_SHARE: Partial<Record<WeaponKind, number>> = { gunlance: 0.6 };

/** 포격 비중. 직접 넣은 값 > 무기종 기본값 > 0. 포격이 없는 무기는 늘 0 */
export function shellShareOf(settings: DamageSettings, kind: WeaponKind): number {
  if (DEFAULT_SHELL_SHARE[kind] === undefined) return 0;
  return Math.max(0, Math.min(1, settings.shellShare ?? DEFAULT_SHELL_SHARE[kind]!));
}

export const MELEE: ReadonlySet<WeaponKind> = new Set<WeaponKind>([
  "great-sword", "long-sword", "sword-shield", "dual-blades", "hammer", "hunting-horn", "lance", "gunlance", "switch-axe", "charge-blade", "insect-glaive",
]);

export type Condition =
  | "enraged" | "fullHealth" | "redHealth" | "counter" | "adrenaline" | "stamina" | "latent" | "guard" | "foray" | "draw"
  | "overcome" | "meal" | "clash" | "burst" | "guts" | "ailment" | "bind" | "coalescence";

export const CONDITIONS: { id: Condition; label: string; uptime: number }[] = [
  { id: "enraged", label: "몬스터 분노 중", uptime: 0.75 }, // 0.5 → 0.75 (2026-12-23, 근거는 README "도전자·교격 기본 가동률")
  { id: "fullHealth", label: "체력 가득", uptime: 0.5 },
  { id: "stamina", label: "스태미나 충분", uptime: 0.7 },
  { id: "latent", label: "힘의 해방 발동 중", uptime: 0.4 },
  { id: "redHealth", label: "체력에 붉은 부분", uptime: 0.2 },
  { id: "counter", label: "역습 발동 중", uptime: 0.3 },
  { id: "adrenaline", label: "교격 발동 중 (회피 성공 뒤)", uptime: 0.3 },
  { id: "guard", label: "가드 뒤 (공격적인 방어)", uptime: 0.2 },
  { id: "foray", label: "몬스터 독·마비 중", uptime: 0.2 },
  { id: "draw", label: "발도 공격 비율", uptime: 0 },
  { id: "overcome", label: "광룡증 극복 뒤 (흑식룡의 힘, 회심률 +15)", uptime: 0.6 },
  { id: "meal", label: "고기 먹은 뒤 (암기소의 힘)", uptime: 0.9 }, // 사용자: 계속 먹으면 됨 (2026-12-18)
  { id: "clash", label: "힘 겨루기·상쇄 뒤 (벽수의 힘)", uptime: 0.15 },
  { id: "burst", label: "연격 유지 (5회 연속 명중 뒤, 연격·흉조룡의 힘)", uptime: 0.7 },
  { id: "guts", label: "근성 발동 전 (주인의 혼)", uptime: 0.9 },
  { id: "ailment", label: "내가 상태 이상 중 (주인의 분노)", uptime: 0.1 },
  { id: "bind", label: "속박에서 풀린 뒤 (동봉룡의 반역)", uptime: 0.05 },
  { id: "coalescence", label: "상태 이상에서 회복한 뒤 (전화위복)", uptime: 0.3 },
];

export type DamageSettings = {
  /** 조건별 가동률 0~1 (없으면 기본값) */
  uptime: Partial<Record<Condition, number>>;
  /** 약점 부위(육질 45 이상)를 때리는 비율 — 약점 특효 */
  weakPoint: number;
  /** 상처를 때리는 비율 — 약점 특효 상처 추가분 */
  wound: number;
  rawHitzone: number;
  elementHitzone: number;
  /** 평균 모션값. null 이면 무기종 기본값 */
  motion: number | null;
  /** 평균 기술별 속성 배율. null 이면 무기종 데이터로 계산 (elementRateOf) */
  elementRate?: number | null;
  /** 건랜스 포격 비중 0~1 (전체 대미지 중 포격 몫). null 이면 무기종 기본값 (shellShareOf) */
  shellShare?: number | null;
  /** "auto" = 무기 예리도 + 장인으로 닿는 가장 높은 색을 유지한다고 봄 */
  sharpness: "auto" | SharpColor;
  /** 힘의 부적 공격력 (실제값). 와일즈는 가지고만 있으면 항상 +6. 수련장 로그로 확인 (2026-12-17) */
  charmAttack: number;
  /** 식사 공격력 (실제값). 수련장 로그의 식사 효과 +5 */
  mealAttack: number;
  /** 예리도가 한 단계 떨어진 채 때리는 비율 0~1. null 이면 무기종 기본값 (sharpDropOf). 예리도가 "auto" 일 때만 */
  sharpDrop?: number | null;
  /** 추천 순위를 매길 때 속성 대미지를 몇 배로 칠지. null 이면 무기종 기본값 (elementFocusOf). 보여 주는 대미지는 그대로 */
  elementFocus?: number | null;
  /**
   * 괴력의 씨앗(아이템 공격력) 값. 암기소의 힘 공격력은 괴력의 씨앗과 겹쳐 쓰여 큰 쪽만 남으므로,
   * 씨앗을 늘 먹는다고 보고 암기소의 힘은 (스킬값 − 이 값)만 더함. 0 이면 스킬값 그대로 (사용자 2026-12-19)
   */
  seedAttack?: number;
};

export const defaultDamageSettings = (): DamageSettings => ({
  uptime: {},
  weakPoint: 0.8,
  wound: 0.3,
  rawHitzone: 60,
  elementHitzone: 20,
  motion: null,
  elementRate: null,
  shellShare: null,
  sharpDrop: null,
  elementFocus: null,
  sharpness: "auto",
  charmAttack: 6,
  mealAttack: 5,
  seedAttack: 10,
});

/**
 * 무기종별 기본 가동률 (사용자 실전 경험). 직접 바꾼 값이 있으면 그게 먼저.
 * 건랜스 2026-12-18: 포격 반동·가드 깎임으로 체력이 가득인 때가 거의 없어 완전 충전은 짧고, 붉은 체력(앙심)은 길다.
 * 쌍검 2026-12-22: 귀인화가 스태미나를 계속 써서 혼신이 거의 켜지지 않는다 (사용자: 혼신은 최하위. 커뮤니티 쌍검 가이드의 가정도 10%).
 * 쌍검 2026-12-23: 체력을 가득 유지하기 힘들어 완전 충전은 계륵 (사용자 실사용).
 * 교격 2026-12-23: 30초 동안 켜지고 켜진 동안은 연장되지 않아 가동률 = 30 / (30 + 다시 회피하기까지 초).
 * 회피가 공격 흐름에 들어 있는 무기는 공통 기본값 0.3(70초마다 한 번)이 너무 낮다. 쌍검 0.75 는 커뮤니티 가이드의 가정, 태도·활 0.6 은 추정치.
 * 랜스·건랜스 2026-12-23: 사용자가 Skill Uptime Tracker 모드로 잰 값(전투 시간 기준, 랜스·건랜스 각 세 판)에 맞춤. 그 전의 체감 0.8 을 대신한다.
 *   랜스 1판(회피·교격 세팅): 수세 52.8, 교격 43.5, 혼신 56.3, 연격 약 67, 동봉룡의 반역 36.7, 암기소의 힘 65.5 (%).
 *   랜스 2판(가드 성능 3 세팅): 수세 65.0, 혼신 63.3, 연격 약 73, 동봉룡의 반역 41.2, 역습 34.7, 완전 충전 21.6 (%).
 *   랜스 3판(가드 성능 3 + 정령의 가호 3): 수세 47.6, 혼신 66.2, 연격 약 74, 동봉룡의 반역 56.7, 역습 57.2, 완전 충전 22.2 (%). 잰 판들의 평균에 맞춤.
 *   건랜스 1판(앙심 세팅): 수세 60.6, 앙심 55.7, 역습 80.0, 연격 약 60, 교격 35.0, 동봉룡의 반역 43.6 (%).
 *   건랜스 2판(같은 세팅 + 가드 성능 3): 수세 55.5, 앙심 65.6, 역습 73.2, 연격 약 69, 교격 13.9, 동봉룡의 반역 34.9 (%).
 *   건랜스 3판(가드 성능 3 + 정령의 가호 3, 교격 없음): 수세 59.8, 앙심 42.8, 역습 62.1, 연격 약 75, 동봉룡의 반역 25.0 (%).
 *   건랜스는 세 판(교격은 두 판) 평균에 맞춤.
 *   연격은 첫 타 뒤 단계의 작은 효과를 5타 뒤 효과로 환산해 더한 추정치.
 */
export const WEAPON_UPTIME: Partial<Record<WeaponKind, Partial<Record<Condition, number>>>> = {
  gunlance: { fullHealth: 0.15, redHealth: 0.55, guard: 0.6, counter: 0.7, burst: 0.7, adrenaline: 0.25, bind: 0.35 },
  "dual-blades": { stamina: 0.05, fullHealth: 0.1, adrenaline: 0.75 },
  "long-sword": { adrenaline: 0.6 },
  bow: { adrenaline: 0.6 },
  lance: { adrenaline: 0.4, guard: 0.55, stamina: 0.6, burst: 0.7, meal: 0.65, counter: 0.45, fullHealth: 0.2, bind: 0.45 },
};

/**
 * 무기종별 "예리도가 한 단계 떨어진 채 때리는 비율" (예리도 유지 스킬이 없을 때, 가정치). 설정 sharpDrop 이 먼저.
 * 쌍검은 타수가 많아 예리도가 빨리 닳는다 → 칼날 연마·명검·달인의 재주에 값어치를 준다 (사용자 2026-12-22).
 * 처음엔 0.4 였는데 실제로 써 보니 흰 예리도가 훨씬 빨리 닳아 0.7 로 올림 (사용자 2026-12-23).
 */
export const WEAPON_SHARP_DROP: Partial<Record<WeaponKind, number>> = { "dual-blades": 0.7 };

export function sharpDropOf(settings: DamageSettings, kind: WeaponKind): number {
  if (!MELEE.has(kind) || settings.sharpness !== "auto") return 0;
  return Math.max(0, Math.min(1, settings.sharpDrop ?? WEAPON_SHARP_DROP[kind] ?? 0));
}

export const uptimeOf = (s: DamageSettings, c: Condition, kind?: WeaponKind | null): number =>
  s.uptime[c] ?? (kind ? WEAPON_UPTIME[kind]?.[c] : undefined) ?? CONDITIONS.find((x) => x.id === c)!.uptime;

/**
 * 무기종별 "속성 우선도": 추천할 때 속성 대미지를 몇 배로 치는지 (취향 값, 기본 1 = 대미지 그대로).
 * 쌍검 2.5 (사용자 2026-12-22): 속성 강화·회심격【속성】·연격·선전호응·전화위복 쪽을 먼저 고른다. 화면의 대미지에는 곱하지 않는다.
 */
export const WEAPON_ELEMENT_FOCUS: Partial<Record<WeaponKind, number>> = { "dual-blades": 2.5 };

export const elementFocusOf = (settings: DamageSettings, kind: WeaponKind): number =>
  Math.max(0, settings.elementFocus ?? WEAPON_ELEMENT_FOCUS[kind] ?? 1);

// ---------------- 스킬 효과 ----------------

type Mods = {
  /** 무기 공격력에 곱하는 배율 */
  attackMul: number;
  attackAdd: number;
  affinity: number;
  /** 회심 배율 (기본 1.25) */
  critMul: number;
  elementMul: number;
  elementAdd: number;
  /** 장인 레벨 */
  handicraft: number;
  /** 포격에만 곱하는 배율 (포술) */
  shellMul: number;
  /** 회심이 났을 때 속성에 곱하는 배율 (회심격【속성】) */
  elementCritMul: number;
  /** 예리도가 떨어진 채 때리는 비율에 곱하는 값 (명검·칼날 연마) */
  sharpLoss: number;
  /** 회심이 났을 때 예리도가 줄지 않을 확률 (달인의 재주) */
  critNoLoss: number;
};

type Ctx = { settings: DamageSettings; kind: WeaponKind; element: ElementType | null; levels: Map<string, number> };
/** v = 그 레벨의 게임 수치 4개 */
type Effect = { label?: string; condition?: Condition; canApply?: (kind: WeaponKind) => boolean; apply: (m: Mods, v: number[], u: number, ctx: Ctx) => void };

/** 전화위복에서 속성 배율이 큰 쪽(데이터 1번째 값)을 쓰는 무기군: 중량·단발/차지 비중이 큰 무기.
 *  나머지(한손검·쌍검·태도·랜스·조충곤·활·보우건)는 2번째 값. 사용자가 찾은 무기군 구분 (2026-12-16) */
export const COALESCENCE_HEAVY: ReadonlySet<WeaponKind> = new Set<WeaponKind>([
  "great-sword", "hammer", "hunting-horn", "gunlance", "switch-axe", "charge-blade",
]);

/** 광룡증을 극복하면 받는 회심률 (스킬과 상관없는 기본 효과) */
export const OVERCOME_AFFINITY = 15;

const ELEMENTS: ReadonlySet<string> = new Set(["fire", "water", "thunder", "ice", "dragon"]);

const ELEMENT_ATTACK: Record<string, ElementType> = {
  HunterSkill_005: "fire", HunterSkill_006: "water", HunterSkill_007: "ice", HunterSkill_008: "thunder", HunterSkill_009: "dragon",
};

/** 게임 스킬 이름표 → 효과. u = 가동률 (조건 없는 스킬은 1) */
const EFFECTS: Record<string, Effect> = {
  // 공격: [배율%, 더하기]
  HunterSkill_000: { apply: (m, v) => { m.attackMul *= v[0] / 100; m.attackAdd += v[1]; } },
  // 간파: [회심률]
  HunterSkill_001: { apply: (m, v) => { m.affinity += v[0]; } },
  // 슈퍼회심: [회심 배율%]
  HunterSkill_002: { apply: (m, v) => { m.critMul = v[0] / 100; } },
  // 약점 특효: [약점 회심률, 상처 추가 회심률]
  HunterSkill_062: { apply: (m, v, _u, c) => { m.affinity += v[0] * c.settings.weakPoint + v[1] * c.settings.wound; } },
  // 도전자: [공격, 회심률]
  HunterSkill_058: { condition: "enraged", apply: (m, v, u) => { m.attackAdd += v[0] * u; m.affinity += v[1] * u; } },
  // 완전 충전·앙심·역습·교격: [공격]
  HunterSkill_059: { condition: "fullHealth", apply: (m, v, u) => { m.attackAdd += v[0] * u; } },
  HunterSkill_060: { condition: "redHealth", apply: (m, v, u) => { m.attackAdd += v[0] * u; } },
  HunterSkill_110: { condition: "counter", apply: (m, v, u) => { m.attackAdd += v[0] * u; } },
  HunterSkill_115: { condition: "adrenaline", apply: (m, v, u) => { m.attackAdd += v[0] * u; } },
  // 혼신: [회심률],  힘의 해방: [회심률, 스태미나]
  HunterSkill_064: { condition: "stamina", apply: (m, v, u) => { m.affinity += v[0] * u; } },
  HunterSkill_063: { condition: "latent", apply: (m, v, u) => { m.affinity += v[0] * u; } },
  // 공격적인 방어: [배율%] — 가드할 수 없는 무기(태도·해머·쌍검 등)는 효과 없음
  HunterSkill_028: {
    condition: "guard",
    canApply: (kind) => GUARD_WEAPONS.has(kind),
    apply: (m, v, u) => { m.attackMul *= 1 + (v[0] / 100 - 1) * u; },
  },
  // 공세: [공격, 회심률]
  HunterSkill_111: { condition: "foray", apply: (m, v, u) => { m.attackAdd += v[0] * u; m.affinity += v[1] * u; } },
  // 발도술【기】: [회심률]
  HunterSkill_029: { condition: "draw", apply: (m, v, u) => { m.affinity += v[0] * u; } },
  // 포술: [?, 용격포 관련, 포격 불속성(실제값), 포격 배율%] — 4번째 값(110/120/130)을 포격 배율로 봄.
  // 포술 3 은 건랜스 필수 스킬이라 추천 순위에는 영향이 거의 없고, 포격 몫의 크기만 바뀐다
  HunterSkill_035: { canApply: (kind) => kind === "gunlance", apply: (m, v) => { m.shellMul *= v[3] / 100; } },
  // 장인: 레벨만 씀 (예리도 +10 × 레벨)
  HunterSkill_014: { apply: () => {} },
  // 회심격【속성】: SkillData 값이 0 이라 PlayerSkillParam._AttrPowerRateData 의 표를 옮김 (MHWS-in-json 2026-12).
  // 회심이 났을 때만 속성에 곱함. game8 의 무기군별 수치와 같음 (경량 1.05/1.1/1.15)
  HunterSkill_003: {
    apply: (m, _v, _u, c) => {
      const lv = Math.min(3, Math.max(1, c.levels.get("HunterSkill_003") ?? 1)) - 1;
      m.elementCritMul = (COALESCENCE_HEAVY.has(c.kind) ? ELEMENT_CRIT.heavy : ELEMENT_CRIT.light)[lv];
    },
  },
  // 예리도 유지: 명검 [안 줄 확률%], 칼날 연마 [간 뒤 안 주는 시간(초)], 달인의 재주 [회심 때 안 줄 확률%].
  // 예리도가 떨어진 채 때리는 비율(sharpDropOf)을 줄인다. 그 비율이 0 인 무기는 영향 없음
  HunterSkill_015: { apply: (m, v) => { m.sharpLoss *= 1 - v[0] / 100; } },
  HunterSkill_017: { apply: (m, v) => { m.sharpLoss *= Math.max(0, 1 - v[0] / SHARPEN_CYCLE); } },
  HunterSkill_004: { apply: (m, v) => { m.critNoLoss = v[0] / 100; } },
  // 시리즈·그룹 스킬
  // 흑식룡의 힘 [감염 중, 극복 뒤]: Ⅰ(2부위)은 광룡증에 걸리게만 하고, 극복하면 누구나 받는 회심률 +15 가 붙음
  // (수련장 로그: 공격력 그대로, 회심률 73 → 88, 2026-12-17). Ⅱ는 여기에 공격력이 더해짐
  HunterSkill_183: { condition: "overcome", apply: (m, v, u) => { m.affinity += OVERCOME_AFFINITY * u; m.attackAdd += v[1] * u; } },
  // 암기소의 힘 [시간, 공격 15/30]: 괴력의 씨앗(+10)과 같은 칸이라 겹치면 큰 쪽만 → 실제 이득은 5/20
  HunterSkill_188: { condition: "meal", apply: (m, v, u, c) => { m.attackAdd += Math.max(0, v[1] - (c.settings.seedAttack ?? 10)) * u; } },
  // 연격: 게임 SkillData 값이 0 이라 계산식(calcContinuousAttackAdd*)의 표를 옮김. 5회 연속 명중 뒤 값 × 가동률.
  // 출처 mhws-info.eggtargaryen.com HunterSkill_114, game8 연격 표와 같음 (2026-12-19). 속성은 실제값(표시값 / 10)
  HunterSkill_114: {
    condition: "burst",
    apply: (m, _v, u, c) => {
      const lv = Math.min(5, Math.max(1, c.levels.get("HunterSkill_114") ?? 1)) - 1;
      const t = BURST[c.kind] ?? BURST_DEFAULT;
      m.attackAdd += t.attack[lv] * u;
      if (c.element) m.elementAdd += t.element[lv] * u;
    },
  },
  HunterSkill_175: { condition: "clash", apply: (m, v, u) => { m.attackAdd += v[0] * u; } }, // 벽수의 힘 [공격, 시간]
  HunterSkill_186: {
    condition: "burst", // 흉조룡의 힘 [연장, 공격]: 연격이 있어야 의미가 있음
    apply: (m, v, u, c) => { if ((c.levels.get("HunterSkill_114") ?? 0) > 0) m.attackAdd += v[1] * u; },
  },
  HunterSkill_205: { condition: "guts", apply: (m, v, u) => { m.attackMul *= 1 + (v[0] / 100 - 1) * u; } }, // 주인의 혼 [공격%, 방어%, ...]
  HunterSkill_171: { condition: "ailment", apply: (m, v, u) => { m.attackAdd += v[0] * u; } }, // 주인의 분노 [공격]
  HunterSkill_179: { condition: "bind", apply: (m, v, u) => { m.attackAdd += v[1] * u; } }, // 동봉룡의 반역 [시간, 공격]
  // 거극룡의 묵시록 (선전호응Ⅰ·Ⅱ) [배율%, 더하기(실제값)]: 몬스터 분노 중 속성치 상승, 속성 종류 상관없음.
  // Ⅰ = 1.2배 + 20, Ⅱ = 1.3배 + 40 (표시값) — 사용자가 게임에서 확인한 값과 데이터가 같음
  HunterSkill_239: {
    condition: "enraged",
    apply: (m, v, u, c) => { if (c.element) { m.elementMul *= 1 + (v[0] / 100 - 1) * u; m.elementAdd += v[1] * u; } },
  },
  // 전화위복: [속성 배율% (중량 무기군), 속성 배율% (경량·연타 무기군), 상태 이상 축적 배율%, 0]
  // Lv1~3 = 110/105/105, 120/110/110, 130/115/115 — 사용자가 찾은 값과 게임 데이터가 같음.
  // 상태 이상 축적은 대미지가 아니라서 여기서는 안 씀. 상태 이상에서 회복한 뒤 잠깐 발동 → 가동률만큼 반영
  HunterSkill_113: {
    condition: "coalescence",
    apply: (m, v, u, c) => {
      if (!c.element) return;
      const mul = (COALESCENCE_HEAVY.has(c.kind) ? v[0] : v[1]) / 100;
      m.elementMul *= 1 + (mul - 1) * u;
    },
  },
};
for (const [key, element] of Object.entries(ELEMENT_ATTACK)) {
  // 속성 공격 강화: [배율%, 더하기(실제값)] — 무기 속성이 같을 때만
  EFFECTS[key] = { apply: (m, v, _u, c) => { if (c.element === element) { m.elementMul *= v[0] / 100; m.elementAdd += v[1]; } } };
}

/** 회심격【속성】 Lv1~3 의 속성 배율 (회심이 났을 때). 무기군은 전화위복과 같음 */
const ELEMENT_CRIT = { heavy: [1.07, 1.14, 1.21], light: [1.05, 1.1, 1.15] };

/** 숫돌로 갈고 다음에 갈 때까지 걸리는 시간(초, 가정치) — 칼날 연마가 덮는 몫 */
const SHARPEN_CYCLE = 180;

/** 연격 5회 연속 명중 뒤 [공격력, 속성(실제값)] 레벨 1~5. 대검·수렵피리, 쌍검·활, 보우건이 다르고 나머지는 같음 */
type BurstTable = { attack: number[]; element: number[] };
const BURST_DEFAULT: BurstTable = { attack: [8, 10, 12, 15, 18], element: [6, 8, 10, 12, 14] };
const BURST: Partial<Record<WeaponKind, BurstTable>> = {
  "great-sword": { attack: [10, 12, 14, 16, 18], element: [8, 10, 12, 16, 20] },
  "hunting-horn": { attack: [10, 12, 14, 16, 18], element: [8, 10, 12, 16, 20] },
  "dual-blades": { attack: [8, 10, 12, 15, 18], element: [4, 6, 8, 10, 12] },
  bow: { attack: [6, 7, 8, 9, 10], element: [4, 6, 8, 10, 12] },
  "light-bowgun": { attack: [6, 7, 8, 9, 10], element: [4, 6, 8, 10, 12] },
  "heavy-bowgun": { attack: [6, 7, 8, 9, 10], element: [4, 6, 8, 10, 12] },
};

/** 대미지에 영향이 있지만 수치를 확실히 몰라 계산에 넣지 않은 스킬 */
const NOT_COUNTED = new Set([
  "속성 변환", "쇄인자격", "속성 흡수", "심안", "발도술【힘】",
  "화룡의 힘", "해룡의 와뢰", "염옥소의 반역", "오메가 공명", "암흑기사의 증표", "모피의 고양", "천인룡의 투지",
  "화무의 기도", "용화의 기도", "몽화의 기도", "축요의 기도", "눈사자의 투지", "권의 극에 달한 자",
]);

// ---------------- 무기 ----------------

export type WeaponStats = {
  kind: WeaponKind;
  /** 실제 공격력 */
  attack: number;
  affinity: number;
  /** 실제 속성값 (표시값 / 10) */
  element: { type: ElementType; value: number } | null;
  sharpness: Sharpness | null;
  handicraft: number[];
};

/** 아티아 무기는 프로필 값 (속성은 표시값으로 저장돼 있어서 /10) */
export function weaponStats(
  weapon: Weapon,
  artian?: { attack: number | null; affinity: number | null; element: { type: ElementType; value: number } | null } | null,
): WeaponStats {
  const own = weapon.specials.find((s) => s.kind === "element" && !s.hidden);
  const baseElement = own ? { type: own.type as ElementType, value: own.value } : null;
  const element = artian ? (artian.element ? { type: artian.element.type, value: artian.element.value / 10 } : null) : baseElement;
  return {
    kind: weapon.kind,
    attack: artian?.attack ?? weapon.attack,
    affinity: artian?.affinity ?? weapon.affinity,
    // 상태 이상(독·마비 등)은 속성 대미지가 아니라서 뺀다
    element: element && ELEMENTS.has(element.type) ? element : null,
    sharpness: weapon.sharpness,
    handicraft: weapon.handicraft,
  };
}

/** 장인 레벨까지 늘린 예리도에서 가장 높은 색. 예리도 정보가 없으면(R8 아티아) 하양으로 봄 */
export function topSharpness(w: WeaponStats, handicraftLevel: number): SharpColor | null {
  if (!MELEE.has(w.kind)) return null;
  if (!w.sharpness) return "white";
  const bar = SHARP_COLORS.map((c) => w.sharpness![c]);
  let top = bar.reduce((t, v, i) => (v > 0 ? i : t), 0);
  // handicraft = 장인 10 포인트 단위로, 지금 가장 높은 색부터 차례로 늘어나는 양
  let left = handicraftLevel;
  let color = top;
  for (const n of w.handicraft) {
    if (left <= 0) break;
    const take = Math.min(n, left);
    if (take > 0) top = color;
    left -= take;
    color++;
  }
  return SHARP_COLORS[Math.min(top, SHARP_COLORS.length - 1)];
}

// ---------------- 계산 ----------------

export type DamageResult = {
  /** 1타 기대 대미지 (가정치 기준) */
  hit: number;
  /** 추천 순위를 매기는 값: hit 에서 속성 몫만 속성 우선도 배로 친 것 (우선도 1 이면 hit 과 같음).
   *  회심을 쳐주지 않는 무기(AFFINITY_IGNORED, 건랜스)는 스킬로 오른 회심률·회심 배율을 빼고 계산 */
  score: number;
  /** 칼날(포격이 아닌) 공격 1타 */
  blade: number;
  /** 포격 1발 (포격이 없는 무기는 0) */
  shell: number;
  /** 계산에 쓴 포격 비중 */
  shellShare: number;
  /** 물리 기댓값 (모션값 100, 육질 100 기준) */
  efr: number;
  /** 속성 기댓값 (육질 100 기준) */
  efe: number;
  attack: number;
  affinity: number;
  critMul: number;
  /** 회심이 났을 때 속성 배율 (회심격【속성】, 없으면 1) */
  elementCritMul: number;
  element: number;
  sharpness: SharpColor | null;
  /** 효과를 반영한 조건 */
  conditions: Condition[];
  /** 빌드에 있지만 계산에 넣지 않은 스킬 이름 */
  notCounted: string[];
  melee: boolean;
};

/** levels: 게임 스킬 이름표 → 레벨 (시리즈·그룹 스킬은 발동 레벨) */
export function damageFromLevels(di: DamageIndex, w: WeaponStats, levels: Map<string, number>, settings: DamageSettings): DamageResult {
  // 공격력 = 무기 × 배율들(공격·주인의 혼 …) + 더하기들(스킬·힘의 부적·식사) — 수련장 로그에서 소수점까지 일치
  const m: Mods = { attackMul: 1, attackAdd: (settings.charmAttack ?? 6) + (settings.mealAttack ?? 5), affinity: w.affinity, critMul: 1.25, elementMul: 1, elementAdd: 0, handicraft: 0, shellMul: 1, elementCritMul: 1, sharpLoss: 1, critNoLoss: 0 };
  const ctx: Ctx = { settings, kind: w.kind, element: w.element?.type ?? null, levels };
  const conditions: Condition[] = [];
  const notCounted: string[] = [];
  for (const [key, level] of levels) {
    if (level <= 0) continue;
    if (key === "HunterSkill_014") m.handicraft = level;
    const e = EFFECTS[key];
    const values = di.params.get(key)?.[level - 1];
    if (!e || !values) {
      const name = di.nameOf.get(key);
      if (name && NOT_COUNTED.has(name)) notCounted.push(name);
      continue;
    }
    if (e.canApply && !e.canApply(w.kind)) continue;
    const u = e.condition ? uptimeOf(settings, e.condition, w.kind) : 1;
    if (e.condition && !conditions.includes(e.condition)) conditions.push(e.condition);
    e.apply(m, values, u, ctx);
  }
  const attack = w.attack * m.attackMul + m.attackAdd;
  const clampAffinity = (a: number) => Math.max(-100, Math.min(100, a));
  const affinity = clampAffinity(m.affinity);
  const sharp = settings.sharpness === "auto" ? topSharpness(w, m.handicraft) : MELEE.has(w.kind) ? settings.sharpness : null;
  const worn = sharp ? SHARP_COLORS[Math.max(0, SHARP_COLORS.indexOf(sharp) - 1)] : null;
  const element = w.element ? w.element.value * m.elementMul + m.elementAdd : 0;
  const motion = settings.motion ?? DEFAULT_MOTION[w.kind];
  /** 칼날 1타. 회심률·회심 배율만 바꿔 가며 계산할 수 있게 따로 둔다 */
  const bladeWith = (aff: number, critMul: number, elementCritMul: number) => {
    const critFactor = aff >= 0 ? 1 + (aff / 100) * (critMul - 1) : 1 - (-aff / 100) * 0.25;
    // 예리도가 한 단계 떨어진 채 때리는 비율만큼 아래 색의 보정을 섞는다
    const drop = sharpDropOf(settings, w.kind) * m.sharpLoss * (1 - m.critNoLoss * (Math.max(0, aff) / 100));
    const mix = (t: Record<SharpColor, number>) => (sharp ? t[sharp] * (1 - drop) + t[worn!] * drop : 1);
    const efr = attack * mix(RAW_SHARP) * critFactor;
    const efe = element * mix(ELEMENT_SHARP) * (1 + (Math.max(0, aff) / 100) * (elementCritMul - 1));
    const elementHit = (efe * elementRateOf(settings, w.kind) * settings.elementHitzone) / 100;
    return { efr, efe, elementHit, blade: (efr * motion * settings.rawHitzone) / 10000 + elementHit };
  };
  const { efr, efe, elementHit, blade } = bladeWith(affinity, m.critMul, m.elementCritMul);
  // 포격 1발: 공격력 × 모션값만 탄다. 회심·예리도·육질 모두 무관 (수련장 로그: 육질·예리도 배율 1.0,
  // 94발 중 회심 0, 대미지 = 공격적인 방어까지 넣은 공격력 × 모션값). 포술 3 = 1.3배를 기준 1로 둔다
  const share = shellShareOf(settings, w.kind);
  const shell = share > 0 ? (attack * (m.shellMul / SHELL_REF_MUL) * motion) / 100 : 0;
  const hit = (1 - share) * blade + share * shell;
  // 순위 값: 회심을 쳐주지 않는 무기는 무기 자체 회심률만 남긴다
  const ranked = AFFINITY_IGNORED.has(w.kind) ? bladeWith(clampAffinity(w.affinity), 1.25, 1) : { blade, elementHit };
  const score = (1 - share) * (ranked.blade + ranked.elementHit * (elementFocusOf(settings, w.kind) - 1)) + share * shell;
  return { hit, score, blade, shell, shellShare: share, efr, efe, attack, affinity, critMul: m.critMul, elementCritMul: m.elementCritMul, element, sharpness: sharp, conditions, notCounted, melee: MELEE.has(w.kind) };
}

export type DamageIndex = {
  /** 앱 스킬 id → 게임 스킬 이름표 */
  keyOf: Map<number, string>;
  nameOf: Map<string, string>;
  /** 게임 스킬 이름표 → 레벨별 수치 */
  params: Map<string, number[][]>;
  /** 대미지 계산에 들어가는 스킬 id (탐색 목표용) */
  damageSkills: number[];
};

const cache = new WeakMap<GameIndex, DamageIndex>();

export function damageIndex(ix: GameIndex): DamageIndex {
  const hit = cache.get(ix);
  if (hit) return hit;
  const keyOf = new Map<number, string>();
  const nameOf = new Map<string, string>();
  const params = new Map<string, number[][]>();
  for (const s of ix.data.skills) {
    if (!s.params) continue;
    keyOf.set(s.id, s.params.key);
    nameOf.set(s.params.key, s.name.ko);
    params.set(s.params.key, s.params.values);
  }
  const damageSkills = ix.data.skills.filter((s) => s.params && EFFECTS[s.params.key]).map((s) => s.id);
  const out = { keyOf, nameOf, params, damageSkills };
  cache.set(ix, out);
  return out;
}

/** 스킬 id·레벨 목록 → 이름표·레벨 */
export function levelsByKey(ix: GameIndex, skills: SkillLevel[]): Map<string, number> {
  const { keyOf } = damageIndex(ix);
  const out = new Map<string, number>();
  for (const s of skills) {
    const key = keyOf.get(s.skillId);
    if (key) out.set(key, Math.max(out.get(key) ?? 0, s.level));
  }
  return out;
}

/** 빌더 계산 결과로 대미지 */
export function damageOfSummary(ix: GameIndex, summary: BuildSummary, w: WeaponStats, settings: DamageSettings): DamageResult {
  const di = damageIndex(ix);
  const levels = levelsByKey(ix, [
    ...summary.skills.map((s) => ({ skillId: s.skillId, level: s.level })),
    ...summary.bonuses.map((b) => ({ skillId: b.skillId, level: b.level })),
  ]);
  return damageFromLevels(di, w, levels, settings);
}

/** 게임 화면 공격력 = 실제 공격력 × 무기종 배율. 배율은 무기 데이터(표시값 / 실제값)에서 구한다 */
export function displayFactor(ix: GameIndex, kind: WeaponKind): number {
  const ratios = ix.data.weapons.filter((w) => w.kind === kind && w.attack > 0 && w.attackDisplay > 0).map((w) => w.attackDisplay / w.attack);
  if (!ratios.length) return 1;
  ratios.sort((a, b) => a - b);
  return Math.round(ratios[Math.floor(ratios.length / 2)] * 10) / 10;
}

/** 조건부 효과를 모두 끈 설정 (게임 장비 화면에 나오는 상시 값과 비교용) */
export const alwaysOnSettings = (s: DamageSettings): DamageSettings => ({
  ...s,
  uptime: Object.fromEntries(CONDITIONS.map((c) => [c.id, 0])),
  weakPoint: 0,
  wound: 0,
  mealAttack: 0,
});
