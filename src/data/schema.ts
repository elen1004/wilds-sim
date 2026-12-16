// 앱이 쓰는 게임 데이터 형식. scripts/build-data.ts 가 MHDB 원본을 이 형식으로 바꿔
// public/data/wilds-data.json 에 저장한다. id는 MHDB id를 그대로 쓴다.

export type Loc = { ko: string; en: string };

export type SkillKind = "armor" | "weapon" | "set" | "group";

export type SkillRank = {
  level: number;
  /** 시리즈·그룹 스킬의 단계 이름 (예: 무진장Ⅰ). 일반 스킬은 null */
  name: Loc | null;
  description: Loc;
};

export type Skill = {
  id: number;
  name: Loc;
  kind: SkillKind;
  maxLevel: number;
  ranks: SkillRank[];
  /** 게임 데이터의 레벨별 수치 (대미지 계산용). 없으면 수치를 모름 */
  params?: SkillParams;
};

/**
 * 게임 데이터 SkillData 의 스킬 수치. key = 게임 안 스킬 이름표 (예: HunterSkill_000 = 공격),
 * values[레벨-1] = 수치 4개 (뜻은 스킬마다 다름, src/core/damage.ts 참고)
 */
export type SkillParams = { key: string; values: number[][] };

/** 장비에 붙은 스킬 한 줄 */
export type SkillLevel = { skillId: number; level: number };

export type ArmorPart = "head" | "chest" | "arms" | "waist" | "legs";
export const ARMOR_PARTS: readonly ArmorPart[] = ["head", "chest", "arms", "waist", "legs"];

export type Resistances = { fire: number; water: number; ice: number; thunder: number; dragon: number };

export type ArmorPiece = {
  id: number;
  setId: number;
  part: ArmorPart;
  name: Loc;
  rank: "low" | "high";
  rarity: number;
  defense: { base: number; max: number };
  resistances: Resistances;
  /** 방어구 장식주 슬롯 크기 (1~3), 큰 것부터 */
  slots: number[];
  /** 한계돌파 후 슬롯 (레어도 5·6만, 나머지는 null). 규칙: src/data/transcend.ts */
  transcendSlots: number[] | null;
  /** 방어구 스킬만 */
  skills: SkillLevel[];
  /**
   * 이 부위가 1부위를 보태는 시리즈·그룹 스킬 id. 부위마다 MHDB 값을 그대로 쓴다.
   * 대부분 세트의 setBonus/groupBonus 와 같지만, 고그 방어구는 부위마다
   * 거극룡의 묵시록 + 다른 시리즈 하나를 함께 갖는다 (게임에서 확인, 빌드 3).
   */
  bonusSkills: number[];
};

/** 시리즈/그룹 스킬: 해당 부위 수가 pieces 이상이면 level 로 발동 */
export type PieceBonus = {
  skillId: number;
  thresholds: { pieces: number; level: number }[];
};

export type ArmorSet = {
  id: number;
  /** 게임 안 고정 번호 (app.ArmorDef.SERIES_Fixed). 내보내기 파일의 방어구를 찾을 때 씀 */
  gameId: number;
  name: Loc;
  pieceIds: number[];
  setBonus: PieceBonus | null;
  groupBonus: PieceBonus | null;
};

export type Decoration = {
  id: number;
  name: Loc;
  kind: "weapon" | "armor";
  slot: number;
  rarity: number;
  skills: SkillLevel[];
};

/** 제작 호석 (단계별로 한 줄) */
export type CraftedCharm = {
  id: number;
  charmId: number;
  name: Loc;
  level: number;
  rarity: number;
  skills: SkillLevel[];
};

export type WeaponKind =
  | "great-sword" | "long-sword" | "sword-shield" | "dual-blades"
  | "hammer" | "hunting-horn" | "lance" | "gunlance"
  | "switch-axe" | "charge-blade" | "insect-glaive"
  | "light-bowgun" | "heavy-bowgun" | "bow";

export const WEAPON_KIND_KO: Record<WeaponKind, string> = {
  "great-sword": "대검", "long-sword": "태도", "sword-shield": "한손검", "dual-blades": "쌍검",
  hammer: "해머", "hunting-horn": "수렵피리", lance: "랜스", gunlance: "건랜스",
  "switch-axe": "슬래시액스", "charge-blade": "차지액스", "insect-glaive": "조충곤",
  "light-bowgun": "라이트보우건", "heavy-bowgun": "헤비보우건", bow: "활",
};
export const WEAPON_KINDS = Object.keys(WEAPON_KIND_KO) as WeaponKind[];

export type Sharpness = {
  red: number; orange: number; yellow: number; green: number;
  blue: number; white: number; purple: number;
};

export type WeaponSpecial = {
  kind: "element" | "status";
  /** fire, water, ice, thunder, dragon, poison, paralysis, sleep, blastblight */
  type: string;
  value: number;
  hidden: boolean;
};

export type Weapon = {
  id: number;
  /** 게임 안 무기 번호 (무기종 안에서 고유, app.WeaponDef.*Id). 앱이 만든 R8 아티아는 -1 */
  gameId: number;
  kind: WeaponKind;
  name: Loc;
  rarity: number;
  /** 표시 공격력이 아닌 실제 공격력 (MHDB damage.raw) */
  attack: number;
  attackDisplay: number;
  affinity: number;
  defenseBonus: number;
  specials: WeaponSpecial[];
  sharpness: Sharpness | null;
  /** MHDB handicraft 값 그대로 (장인 스킬로 늘어나는 예리도). 해석은 M4에서 */
  handicraft: number[];
  /** 무기 장식주 슬롯 크기 (1~3), 큰 것부터 */
  slots: number[];
  skills: SkillLevel[];
  /** 고마 아티아 무기 (시리즈·그룹 스킬이 하나씩 무작위로 붙음 → 빌드에서 입력) */
  gogmaArtian: boolean;
  /**
   * R8 아티아 무기 대표 항목. MHDB 에 R8 아티아가 없어서 앱이 무기종마다 하나씩 만든다
   * (id 90001~, 슬롯 ③③③, 스킬 없음). 실제 공격력·속성은 프로필의 보유 무기에 입력.
   */
  artianR8: boolean;
  /** 무기종 고유 값 (병, 포격 타입, 탄 등) 원본 그대로 */
  extra: Record<string, unknown>;
};

/**
 * 감정 호석 생성표 (게임 데이터 RandomAmulet* 표, scripts/talisman-pool.ts).
 * 호석 하나 = 틀 하나: 스킬 1~3을 각각 정해진 묶음에서 하나씩 뽑고(0 = 스킬 없음), 슬롯은 틀에 정해져 있다.
 */
export type TalismanPool = {
  source: string;
  /** 묶음 번호 → 그 묶음에서 나올 수 있는 스킬·레벨 */
  groups: { id: number; skills: SkillLevel[] }[];
  templates: { rarity: number; groups: number[]; slots: { kind: "weapon" | "armor"; size: number }[] }[];
};

export type GameData = {
  meta: {
    source: "MHDB (wilds.mhdb.io)";
    /** MHDB /version 값 = 데이터 추출 시각 */
    sourceVersion: string;
    builtAt: string;
    /** 마지막으로 확인한 게임 버전 */
    gameVersion: string;
    overridesApplied: number;
  };
  skills: Skill[];
  armor: ArmorPiece[];
  armorSets: ArmorSet[];
  decorations: Decoration[];
  charms: CraftedCharm[];
  weapons: Weapon[];
  talismanPool: TalismanPool;
};
