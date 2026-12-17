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


## 장착 장비 덤프 (게임 실측, 2026-12-17)
`reframework/autorun/WildsSimEquippedDump.lua` 를 같은 autorun 폴더에 넣는다. **읽기만 하고 장비·세이브 값은 바꾸지 않는다.**

- 게임에서 **F9** (또는 REFramework 메뉴 "WildsSim Equipped Dump" → Dump) → `reframework/data/WildsSim/equipped.json`.
  화면에는 아무것도 뜨지 않는다. REFramework 창에 키보드 초점이 있으면 F9 가 안 먹으니 게임 화면을 한 번 누르고 F9.
- 내용: 장착 무기(상자 번호·이름·장식주)·무기 수치, 방어구 5부위, 호석, 발동 스킬(`skills`: `level` = 최대 레벨로 자른 값,
  `pieces` = 자르기 전 합계 = 시리즈·그룹 스킬은 부위 수), `label`(메뉴에서 세트 이름 입력), 덤프 시각.
- 개인 파일이라 저장소에 올리지 않는다.
- 쓰는 법: 시뮬 세트를 게임 마이 세트("SIM-01" …)로 한 번 등록 → 마이 세트 불러오기 → F9 → 파일을 시뮬 기대 스킬과 대조.

## 수련장 대미지 기록 도우미 (2026-12-17)

`reframework/autorun/WildsSimRecordHelper.lua` — MHWilds Analytics(별도 모드)가 설치돼 있을 때만 동작해요.

- 그 모드는 수련장에 들어갈 때만 기록을 켜고 "Dump & Stop Recording" 을 누르면 꺼서, 다시 재려면 수련장을 나갔다 와야 했어요.
- **F10** (또는 REFramework 메뉴 "WildsSim Record Helper" 의 버튼): 기록이 꺼져 있으면 새로 켜고, 켜져 있으면 저장하고 꺼요. 파일은 그 모드와 같은 `reframework/data/mh_analytics/training_<시각>.json`.
- 장비·저장 데이터는 건드리지 않아요.

## 장착 위치 안내 지시서 (2026-12-17)

F9 덤프가 `equipped.json` 과 함께 `box.json`(장비 상자 전체: 상자 번호·게임 정렬 번호·이름·낀 장식주, 장식주 남는 재고)도 저장해요. 이것도 읽기만 해요.

- 게임 상자 화면(정렬 "기본")은 무기종·부위별로 게임 정렬 번호(SortId) → 상자 번호 순서로 6열 × 9행씩 보여 줘요.
- `node scripts/equip-guide.ts <wilds-sim-builds.json> box.json talismans.json "세팅 이름"` 이 장비마다 "3페이지 7행 1열" 같은 칸 위치,
  장식주를 재고에서 쓸지 어느 장비에서 빼 올지, 호석을 어떤 스킬로 정렬하면 빨리 나오는지를 적은 지시서(Markdown)를 만들어요.
- 2026-12-17 거극주혼 건랜스를 이 지시서로 끼우는 데 약 6~7분 (전에는 16분). F9 덤프 스킬이 시뮬과 일치.
- 2026-12-17 거극주혼 슬액(SIM-05) 뒤로 장식주 안내를 칸 단위로 바꿈:
  - 장식주 편집 화면은 부위마다 3줄(빈 칸도 한 줄): 무기 1~3, 보조 무기 4~6, 머리 7~9 … 호석 22~24. 지시서가 "몇 번째 줄"을 적어 줘요.
  - 방어구 장식주 목록(정렬 "기본")은 칸 크기 이하 장식주를 큰 것 → 게임 정렬 번호 순으로, 남는 재고가 있는 것만 한 페이지 12줄씩 보여 줘요. 지시서가 "1페이지 4번째 줄"처럼 적어 줘요.
  - 무기 장식주·호석은 X → 장비 스킬 거르기 목록(한 페이지 16줄, 가나다순)의 위치를 적어 줘요. 무기 장식주 거르기는 칸을 옮겨도 유지돼요.
  - 이미 끼운 장식주는 칸이 달라도 그대로 둬요(게임은 어느 칸인지 상관없음).
