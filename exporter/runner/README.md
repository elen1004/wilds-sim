# PC 실행 스크립트 (키 누르기 + 화면 확인을 PC 안에서)

컴퓨터 사용으로 세트를 끼울 때 가장 느린 부분은 "키 누르기 → Claude 가 화면 상태 파일을 받아 읽기 → 다음 키 결정" 왕복이었어요(한 번에 15~20초, 세트 하나에 40번 넘게).
`wilds-run.ps1` 은 이 확인을 PC 안에서 해요. 실행 계획 파일(JSON)대로 키를 누르고, 누를 때마다 게임 화면 상태 파일 `ui_now.txt` 를 0.05초 간격으로 읽어 "이 화면이 나와야 함"을 확인해요. 어긋나면 그 자리에서 멈추고 기록을 남겨요.

## 준비
1. `exporter/reframework/autorun/WildsSimUiState.lua` 최신판을 게임 `reframework\autorun` 에 넣고 REFramework 메뉴(Home) → Reset Scripts. `reframework\data\WildsSim\ui_now.txt` 가 생기면 준비 끝.
2. `wilds-run.ps1`, `run-plan.bat` 을 같은 폴더에 둬요(예: `reframework\data\WildsSim\runner\`). 따로 설치할 것은 없어요(윈도우 기본 PowerShell).

## 계획 만들기 (저장소에서)
```
node scripts/equip-plan.ts <wilds-sim-builds.json> <box.json> <talismans.json> "세팅 이름" --slot 48 --save > plan.json
```
- `box.json`·`talismans.json` 은 게임에서 F9 를 누르면 새로 저장돼요. 장식주 재고가 바뀌면 목록 위치가 달라지니 **계획 만들기 직전에 F9**.
- `--slot N` 마이 세트 N번(빈칸이어야 함)에 등록, `--name` 이름(없으면 세팅 이름), `--save` 끝에 게임 저장.
- 시작 화면: 캠프 메뉴(장비 관리 탭, 커서가 "장비 변경") 또는 장비 변경 화면.

## 실행
- 더블클릭: `run-plan.bat` (같은 폴더의 `plan.json`, 5초 뒤 시작 → 그 사이 게임 창 클릭)
- 명령: `powershell -ExecutionPolicy Bypass -File wilds-run.ps1 -Plan plan.json [-Delay 5] [-DryRun]`
- 멈추기: **Pause 키**. 게임 창이 앞에서 사라져도 멈춰요.
- 결과: `reframework\data\WildsSim\run_log.txt` — 단계마다 걸린 시간, 멈췄으면 이유와 그때 화면 상태.

## 계획 파일 형식
```json
{ "name": "세트 이름", "frame": { "w": 1456, "h": 819 }, "steps": [ { "do": "key", "key": "Space", "expect": "titles 장비 변경", "note": "설명" } ] }
```
모든 단계에 `expect`(정규식, ui_now.txt 전체에 대해)와 `timeout`(초, 기본 2.5)을 붙일 수 있어요.

| do | 하는 일 |
|---|---|
| `key` | `key` 를 `times` 번 (hold 0.18초, gap 0.12초) |
| `move` | 마우스를 `x`,`y` 로 (`frame` 기준 좌표, 실제 화면 크기에 맞춰 늘림) |
| `type` | 글자 입력 (한글 가능, 유니코드 입력) |
| `seek` | `match` 첫 묶음 = 지금 칸 번호 → `target` 까지 방향키. `cols` 가 2 이상이면 격자 |
| `page` | `match` 첫 묶음 = 지금 페이지 → `target` 까지 `next`/`prev` 키 |
| `until` | `match` 가 맞을 때까지 `key` (최대 `max`) |
| `find` | 목록에서 `match` 줄 찾기: `rowKey` 를 `rows` 번, 없으면 `pageKey` 로 다음 페이지 |
| `scan` | `cells` 후보 칸을 차례로 `seek` 하며 `expect` 가 맞는 칸 찾기 |
| `unless` | 지금 `match` 가 맞으면 건너뛰고, 아니면 안의 `steps` 실행 |
| `wait` / `sleep` / `stop` | 확인만 / 기다리기 / 멈추기(손으로 할 단계) |

## 아직 자동으로 안 하는 것 (계획에 `stop` 으로 들어감)
- 다른 장비에 낀 장식주 빼 오기, 장식품 모두 해제
- 장식품 BOX 정렬이 "기본"이 아닐 때
- 스킬이 같은 호석이 여럿일 때 슬롯 모양 구별(경고만 함)

## 실제 게임 시험 (2026-12-19, 거극주혼 슬액)
- 캠프 메뉴에서 시작해 무기·방어구·호석(도전자로 거르기)·장식주 4칸·F9 덤프까지 **29.7초**, 덤프 스킬 13개 모두 시뮬과 일치. 화면 상태 파일로 확인하던 첫 시험(약 13분)보다 약 25배 빠름.
- 이번엔 무기·방어구 몇 개가 앞선 시도에서 이미 끼워져 있어 건너뛰었어요(부위당 약 0.3초 차이).
- 고친 것: 한 페이지뿐인 상자(페이지 표시 꺼짐), 이미 낀 장비 칸(`{DISABLE_SELECT}`)에서 Space = 벗기기 → 이미 낀 장비는 안 누름, 호석 상자 조건 정렬 항목 순서가 다름 → 글자로 찾기, 호석 스킬 목록은 `page N/8 (GUI000027 PNL_Group01)` + 줄 번호 `Item_N`(페이지마다 0부터).
- 정규식 주의: 파일 전체에 대해 맞추므로 줄 끝은 `$` 대신 `\r?\n`.

- 같은 날 이어서: 마이 세트 48번 등록·이름 입력까지 26초(이름은 Return 없이 확정됨), 다른 세팅으로 바꿔 둔 상태에서 다시 끼우기 + 게임 저장까지 53초, 덤프 스킬 일치.
- 계획은 **F9 덤프 시점** 기준이에요. 덤프 뒤에 장비를 바꾸면 장식주 계획이 틀려요(무기·방어구·호석은 화면에서 지금 장착을 보고 판단).
- 시작 메뉴는 열릴 때마다 탭이 달라요. 탭 번호 `SCG_00/itemN`, 저장이 있는 시스템 탭 = item4(최근에 연 메뉴 탭에도 맨 위에 저장이 있음).

## 시험
`WILDS_RUN_MOCK=<파일>` 환경 변수를 주면 키·마우스를 보내지 않고 그 파일에 적어요. 가짜 게임(ui_now.txt 를 고쳐 쓰는 작은 스크립트)과 함께 단계 흐름을 확인할 때 써요.
