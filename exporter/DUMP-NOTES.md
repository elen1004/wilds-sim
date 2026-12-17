# 장비 덤프 해석 노트

`WildsSimEquipDump.lua` 결과를 풀어 가는 기록. 확정된 것만 내보내기 스크립트에 넣는다.

## 덤프 v1 (2026-12-16): 무기 386, 방어구 843, 기타(category 4) 4

장비 상자 칸(`app.savedata.cEquipWork`)이 쓰는 필드: `Category_Gender`, `FreeVal0..5`, `BonusByCreating`,
`BonusByGrinding`, `GrindingNum`, `EquipmentAccessoryIdArray[3]`, `BowgunCustomizeId[4]`.
인자 없는 getter 는 `get_Category`, `get_GenderType` 뿐이라, 값은 직접 풀어야 한다.

### 무기 (`get_Category` = 1) — 확정
- `FreeVal0` = 무기종 순번: 0 대검, 1 한손검, 2 쌍검, 3 태도, 4 해머, 5 수렵피리, 6 랜스, 7 건랜스,
  8 슬래시액스, 9 차지액스, 10 조충곤, 11 활, 12 헤비보우건, 13 라이트보우건
- `FreeVal1` = MHDB 무기 `gameId` (무기종 안에서 고유). 확인: 파멸의 키리에베르도 = 한손검 96, 빌드 6 무기.
- MHDB 에 없는 (무기종, 번호) 조합 중 아티아 보너스가 있는 것 = **R8 아티아 무기** (예: 해머 85, 랜스 84, 건랜스 83).
  → 앱이 만든 R8 아티아 대표 무기(90001~)로 연결하면 된다.
  보너스가 없는데 MHDB 에 없는 것(대검 75, 태도 0, 헤비 66 등)은 MHDB 스냅샷 이후 추가된 무기로 보임.

### 아티아 무기 — 일부만 확인
- `GrindingNum` = 5 이면 아티아 무기 (66개). R7 Ⅱ 는 `BonusByCreating` = 1001001, R8 은 제각각.
- `BonusByGrinding` = 복원 보너스 5개를 세 자리씩 붙인 수. 예) 12015013016011 → [12, 15, 13, 16, 11].
  R7 은 4~8, R8 은 7~17 범위. 번호 → 보너스 이름은 아직 모름 (enum 표 필요).
- `BonusByCreating` = 세 자리씩 3개로 보임. 예) 21081021 → [21, 81, 21]. 끝자리가 1 또는 2. 뜻은 아직 모름.
- `FreeVal5` = 1 인 무기 48개 = R8(고마) 아티아로 보임.
- `FreeVal2` = R7 은 큰 해시값 9종(속성 종류로 보임), R8 은 작은 수 8종(18812, 22611 …): 시리즈·그룹 스킬 조합일 가능성.
- 빌드 6 의 키리에베르도는 상자 1530 또는 1992. 장식주 번호 [414, 434, 394] 가 화염주 세 종류로 보이는 1530 이 유력.

### 방어구 (`get_Category` = 0)
- `FreeVal0` = 방어구 시리즈 **순번** (MHDB 세트 id 와 다름), `FreeVal1` = 부위 0~4, `Category_Gender` = 성별 0/1.
- `FreeVal5` = 1 인 67개가 **한계돌파 표시**로 보임 (확인 필요: R8 고그도 "+" 가 붙음).
- 순번 → MHDB 세트 연결에 `app.ArmorDef.SERIES` / `SERIES_Fixed` 표가 필요 (MHDB `armor_sets.gameId` 가 해시값).

### 장식주
- `EquipmentAccessoryIdArray` = 장식주 순번 (-1 = 빈칸). MHDB `decorations.gameId` 는 해시값 → enum 표로 연결.

## 덤프 v2 (2026-12-16): 번호표·게임 함수 확인 → 내보내기 version 2 에 반영
- 장착 중 장비(`_Equip._EquipIndex.Index`, 0 무기 / 1~5 머리·몸·팔·허리·다리 / 6 호석)가 빌드 6 과 같았음:
  무기 상자 1530 = 파멸의 키리에베르도, 방어구 = 호뢰악룡헬름β·미츠네메일β·고그암α·고그코일β·고그그리브α, 호석 1047.
- **방어구 확정**: `FreeVal0` = `app.ArmorDef.SERIES` 값 → enum 이름 → `SERIES_Fixed` 값 = MHDB `armor_sets.gameId` (194개 전부 일치).
  `FreeVal5` = 한계돌파("+") 표시 = `cEquipWork.isSpUpgrade()`. 빌드 6 의 세 부위 일치, 미츠네헬름α 는 0.
  R7·R8 방어구에도 켜져 있음(게임 화면 "+" 와 같음) → 앱은 한계돌파 슬롯이 있는 R5·R6 만 반영.
- **장식주·스킬**: `ACCESSORY_ID_Fixed` / `HunterDef.Skill_Fixed` 값이 MHDB gameId 와 전부 일치.
- **아티아**: `FreeVal2` = `app.ArtianDef.PERFORMANCE_TYPE_Fixed`(성능·속성 종류). 최종 수치는 게임 함수로 계산:
  `app.WeaponUtil.getAttack/getCritical/getAttribute/getAttributeValue/getSlotLevelArray(무기 번호, 무기종, 성능, 보너스 목록)`,
  보너스 목록은 `app.ArtianUtil.getBonusIdList(work)`.
- **고마 시리즈·그룹 스킬**: 세이브 값에서 바로 풀리지 않음. `app.EquipUtil.getEquipSet(상자 번호)` →
  `getActivateSkillList(EquipSet, bool, bool)` 로 읽도록 내보내기에 넣음 (공격력이 같을 때만 믿음). 실제로 되는지는 다음 내보내기로 확인.
- 이름: `app.ArmorDef.Name(부위, 시리즈)`, `app.WeaponUtil.getWeaponName(WeaponData)` → `via.gui.message.get`.

## 내보내기 version 2 실제 확인 (2026-12-16)
- 아티아 66개 중 R8 고마 아티아 48개 전부 읽힘, 앱 가져오기 문제 0건. R7 아티아Ⅱ 18개는 빌더 대상이 아니라 건너뜀.
- 빌드 6 무기(상자 1530): 공격력 226, 불 45(화면 450), 거극룡의 묵시록 / 수호룡의 맥동 — 게임 화면과 일치.
- `getEquipSet(상자 번호)` + `getActivateSkillList` 는 네 가지 플래그 모두 같은 결과. 목록에는 무기에 낀 장식주 스킬도 들어 있음 → 앱은 시리즈·그룹만 씀.
- 속성값은 내부 값(MHDB raw 단위)으로 옴 → 앱은 ×10 해서 화면 값으로 저장.
- 고마 아티아는 게임 쪽 변형이 MHDB 보다 많고 번호도 어긋남(해머 85 = 금계의 데스반켈, MHDB 에 없음) → 게임이 준 이름으로 찾음.
- 보우건은 속성값 0 (탄으로 정해짐). 건랜스 전조의 프로페네시스 2자루(상자 1933·1934)는 속성값만 있고 종류가 비어 있음 → 다음 내보내기의 `raw.attribute` 로 확인.
- 한계돌파: "+" 67부위 중 R5·R6 31부위를 앱에 반영, 나머지 36부위는 슬롯이 늘지 않는 R7·R8.


## 장착 장비 덤프 (2026-12-17, WildsSimEquippedDump.lua)
- 클래스·필드는 설치된 mh_analytics 모드 Lua 를 읽어서 확인 (오브젝트 익스플로러 화면 탐색 대신).
- `app.EquipUtil.getEquipSets(0)` = 8벌, 순서는 `EQUIP_INDEX` (0 무기 … 6 호석, 7 보조 무기).
- `getActivateSkillList` 의 항목은 `_Skill` 필드만 있고 레벨은 `get_SkillLv()` 메서드.
- 세트 하나씩 부르면 **장비 자체 스킬만** 나옴(장식주 빠짐). 8벌 목록으로 부르면 보조 무기 스킬이 섞이고,
  무기 장식주 스킬은 빠지거나 덜 셈(SIM-01: 슈퍼회심 없음, 공격 4 → 실제 5).
  → 세트 0~6 의 자체 스킬 + 장식주 스킬(`AccessoryUtil.getAllAccessoryWorks` → `_AccessoryWork.ID`, `_AccessoryActiveSkill` 의 `get_SkillLv`)을
  직접 더하고, 최대 레벨(`VariousDataManager._Setting._SkillData` 행의 `_skillId`(Skill_Fixed)·`_SkillLv` 최댓값)로 자름.
- SIM-01(빌드 7)에서 스킬 21개(시리즈·그룹 포함) 레벨·부위 수가 게임 화면·시뮬과 모두 일치.
