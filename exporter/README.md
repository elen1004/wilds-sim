# WildsSim 호석 내보내기

장비 상자의 호석을 파일로 꺼내는 REFramework 스크립트예요. **읽기만 하고 세이브는 바꾸지 않아요.**

## 설치
1. REFramework가 깔려 있어야 해요 (게임 폴더에 `dinput8.dll`).
2. `reframework/autorun/WildsSimTalismanExport.lua`를 게임 폴더의 같은 위치에 복사해요.
   - 예: `C:\Program Files (x86)\Steam\steamapps\common\MonsterHunterWilds\reframework\autorun\`

## 사용
1. 게임을 켜고 캐릭터를 불러와요.
2. `Insert` 키로 REFramework 메뉴 → **Script Generated UI** → **WildsSim Talisman Export** → **Export**.
3. 게임 폴더의 `reframework\data\WildsSim\`에 두 파일이 생겨요.
   - `talismans.json` — 시뮬레이터 앱 가져오기용 (감정 호석의 스킬 id·레벨·한/영/일 이름, 슬롯, 즐겨찾기, 제작 호석 종류·단계)
   - `talismans_wikidb.txt` — mhwilds.wiki-db.com 세팅 시뮬의 호석 가져오기용 (가져오면 사이트의 기존 호석 목록이 **통째로 바뀌어요**)

새 호석을 감정할 때마다 다시 Export 하면 파일이 갱신돼요.

## 알아둘 것
- 게임 업데이트로 내부 구조가 바뀌면 "not found" 메시지가 뜰 수 있어요. 그때는 스크립트를 고쳐야 해요.
- 메뉴 글자는 REFramework 기본 글꼴에 한글이 없을 수 있어서 영어로 했어요.
- 호석 저장 방식은 MIT 라이선스 [bulk-sell-equipment-mhwilds](https://github.com/zamcoder/bulk-sell-equipment-mhwilds)의 설명을 참고했어요.

## talismans.json 형식 (version 1)
```json
{
  "format": "wilds-sim-talismans", "version": 1,
  "exportedAt": "2026-12-16T12:00:00Z", "saveSlot": 0, "boxSize": 1000,
  "talismans": [
    { "box": 12, "rarity": 8, "favorite": true,
      "skills": [ { "id": 7, "level": 3, "nameKo": "…", "nameEn": "…", "nameJa": "…" } ],
      "slots": [ { "type": "weapon", "level": 1 }, { "type": "armor", "level": 1 } ],
      "raw": [3007, 0, 0, 1101] }
  ],
  "crafted": [ { "box": 3, "amuletType": 40, "level": 3 } ]
}
```
- `skills[].id`는 게임 내부 스킬 번호(`app.HunterDef.Skill`)예요. 앱에서는 이름(`nameKo`/`nameEn`)으로 MHDB 데이터와 맞춰요.

## 무기·한계돌파 (version 2, 2026-12-16)

같은 [Export] 버튼으로 `talismans.json` 에 아래 두 목록이 더 들어가요. 앱의 "talismans.json 가져오기"가 호석과 함께 읽어요.
- `artian`: 아티아·고마 아티아 무기. 상자 번호, 무기종(`weaponType`, app.WeaponDef.TYPE 순서), 무기 번호(`weaponId` = MHDB gameId),
  게임이 계산한 최종 공격력·회심·속성·슬롯, 발동 스킬 목록(고마 아티아의 시리즈·그룹 스킬을 여기서 고름).
- `transcended`: 한계돌파("+") 방어구. 시리즈 값과 고정 번호(`seriesFixed` = MHDB `armor_sets.gameId`), 부위(0 머리 ~ 4 다리).
- `talismans_list.txt` 끝에도 아티아 무기와 한계돌파 방어구 목록이 붙어요.

## 장비 구조 덤프 (개발용, M2)

`reframework/autorun/WildsSimEquipDump.lua` 는 아티아 무기 강화 보너스, 고마 아티아 시리즈·그룹 스킬, 방어구 한계돌파가
세이브 어디에 어떤 값으로 들어 있는지 알아내기 위한 일회용 스크립트예요. 읽기만 하고 세이브는 바꾸지 않아요.

1. 게임 폴더 `reframework\autorun\` 에 복사 (호석 내보내기와 같은 곳).
2. 캐릭터를 불러온 뒤 Insert → Script Generated UI → **WildsSim Equip Dump** → [Dump].
3. `reframework\data\WildsSim\equip_dump.json` 이 생겨요. 이 파일로 구조를 해석해서 호석 내보내기에 무기·한계돌파를 더할 예정이에요.
   해석이 끝나면 덤프 스크립트는 지워도 돼요.

