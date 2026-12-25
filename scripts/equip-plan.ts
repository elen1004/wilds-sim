// 실행 계획 만들기: 시뮬 세팅 + 장비 상자 덤프 → PC 실행 스크립트(exporter/runner/wilds-run.ps1)가 읽는 JSON.
//
// 위치 안내 지시서(equip-guide.ts)와 같은 계산으로 "어느 칸·어느 줄"을 정하고,
// 단계마다 게임 화면 상태 파일(ui_now.txt)에서 확인할 글자(정규식)를 붙인다.
// 지금 커서가 어디 있든 맞춰 가도록 칸 이동은 "seek"(지금 칸 번호를 읽어 목표까지 방향키),
// 페이지는 "page"(지금 페이지를 읽어 목표까지)로 적는다. 그래서 상자가 어느 페이지로 열리든 상관없다.
//
// 쓰는 법:
//   node scripts/equip-plan.ts <wilds-sim-builds.json> <box.json> <talismans.json> "세팅 이름" [--slot 48] [--name "마이 세트 이름"] [--save] > plan.json
//   --slot 없으면 마이 세트 등록을 하지 않는다. --save 는 마지막에 게임 저장까지.
// 시작 화면: 캠프 메뉴(장비 관리 탭) 또는 장비 변경 화면.

import { readFileSync } from "node:fs";
import type { BuildsFileV1, ExportedBuild } from "../src/core/buildExport.ts";
import { gameInfo, makeGuide, type RunInfo } from "./equip-guide.ts";

type Step = Record<string, unknown> & { do: string; note?: string };

/** 게임 장비 변경 화면의 무기종 목록 순서 (SCG_List06 itemN, 2026-12-19 화면 상태 파일로 확인) */
export const WEAPON_TYPE_SCREEN = ["대검", "태도", "한손검", "쌍검", "해머", "수렵피리", "랜스", "건랜스", "슬래시액스", "차지액스", "조충곤", "라이트보우건", "헤비보우건", "활"];
/** 장비 칸 목록 (SCG_List00): 0 메인 무기, 1 서브, 2~6 머리·몸통·팔·허리·다리, 7 호석 */
const EQUIP_ROW: Record<string, number> = { 머리: 2, 몸통: 3, 팔: 4, 허리: 5, 다리: 6 };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// 첫 칸은 item0 대신 ITM_… 이름이라 번호가 없다 → seek 가 0 으로 읽는다
// 이미 장착한 칸은 {DISABLE_SELECT} 로 보인다
const cell = (list: string) => `${list}/(?:item(\\d+)|ITM_\\w+) \\{(?:DISABLE_)?SELECT\\}`;
const SLOT_LIST = cell("SCG_List00");
const BOX = cell("SCG_List01");
const BOX_PAGE = "page (\\d+)/\\d+ \\(GUI080001 PNL_Group01/PNL_windowAll01\\)";
const TYPE_LIST = cell("SCG_List06");
const EDIT = cell("SCG_List03");
const DECO_ITEM = (want: string) => `PNL_Group12/FSL_List01/Item_\\d+ \\{SELECT\\}[^\\n]*= \\d+ \\| ${esc(want)}`;
const MYSET = cell("PNL_maysetMenu/SCL_List00");

/**
 * 장식품 BOX 목록의 줄(0~11)에 마우스를 올릴 y 후보 (1456×819 기준).
 * 줄 하나 = 31.5, 첫 줄 가운데 = 258. 예전 값(248 + 34.5×줄)은 아래로 갈수록 밀려 10번째 줄에서 한 줄 건너뛰었다 (2026-12-23 회피주 멈춤 기록으로 다시 맞춤).
 * 줄 높이보다 촘촘하게 위아래를 훑어서, 조금 어긋나도 옆줄까지는 빠짐없이 지나간다. 목록 밖은 뺀다.
 */
export function decoRowYs(row: number): number[] {
  const center = 258 + 31.5 * row;
  return [0, -12, 12, -24, 24, -36, 36].map((d) => Math.round(center + d)).filter((y) => y >= 244 && y <= 620);
}

/** 장착 Space. 이미 같은 장비를 끼고 있으면 누르지 않는다 (커서가 장착 중인 칸에서 Space = 벗기기, 2026-12-19 머리가 벗겨짐) */
/** 상자 열기: 목록이 막 열린 직후엔 Space 가 씹힐 때가 있어(2026-12-20 4번째 세트 무기 상자) 한 번 더 누름.
 * 두 번째 Space 는 1.8초 뒤에야 누르므로 상자가 늦게 열려 안의 칸을 누를 일은 거의 없다 */
function openBox(note: string): Step {
  return { do: "until", key: "Space", match: BOX, max: 2, settle: 1.0, note };
}

function equipSpace(name: string, label: string): Step[] {
  return [
    // 세부 정보의 장착 장비(Group02) 글자가 커서 장비보다 늦게 뜰 수 있어 잠깐 기다린 뒤 판단
    { do: "sleep", sec: 0.25, note: `${label} 장착 장비 표시 기다리기` },
    {
    do: "unless", match: `PNL_Group02: ${esc(name)}( \\||\\r?\\n)`, note: `${label}: 이미 장착 중이면 건너뜀`,
    steps: [{ do: "key", key: "Space", expect: `PNL_Group02: ${esc(name)}( \\||\\r?\\n)`, timeout: 3, note: `${label} 장착` }],
    },
  ];
}

/** 상자 칸: 페이지(Q/E) → 칸(방향키 격자) → 세부 정보 이름 확인 → Space */
function boxPick(index: number, name: string, nameRe: string, label: string): Step[] {
  const page = Math.floor(index / 54) + 1;
  const inPage = index % 54;
  return [
    { do: "page", match: BOX_PAGE, missing: 1, target: page, next: "E", prev: "Q", note: `${label} 상자 ${page}페이지` },
    { do: "seek", match: BOX, target: inPage, cols: 6, max: 30, note: `${label} ${Math.floor(inPage / 6) + 1}행 ${(inPage % 6) + 1}열` },
    { do: "wait", expect: `PNL_Group00: ${nameRe}`, timeout: 1.5, note: `${label} 이름 확인: ${name}` },
  ];
}

export function makeRunPlan(build: ExportedBuild, run: RunInfo, opts: { slot?: number; name?: string; save?: boolean } = {}): { name: string; frame: { w: number; h: number }; steps: Step[]; warnings: string[] } {
  const steps: Step[] = [];
  const warnings: string[] = [];
  const toSlot = (row: number, label: string): Step => ({ do: "seek", match: SLOT_LIST, target: row, note: `장비 칸: ${label}` });

  // 0. 시작: 상자·목록이 열려 있으면 Esc 로 장비 칸 목록(또는 캠프 메뉴)까지 돌아가고, 캠프 메뉴면 장비 변경으로
  // 장식주 편집·상자·목록이 떠 있어도 장비 칸 커서는 보이므로, 그런 창이 하나도 없을 때까지 Esc
  steps.push({ do: "until", key: "Escape", match: `^(?![\\s\\S]*(?:SCG_List03|SCG_List01|SCG_List06|PNL_Group12/FSL|GUI000027|PNL_maysetMenu))[\\s\\S]*${SLOT_LIST}|titles 베이스캠프 메뉴\\r?\\n`, max: 5, settle: 0.3, note: "장비 칸 목록까지 돌아가기" });
  steps.push({
    do: "unless", match: "titles 장비 변경", note: "장비 변경 화면 열기",
    steps: [
      { do: "wait", expect: "GUI090001 [^\\n]*\\{SELECT\\}[^\\n]*= 장비 변경", timeout: 1.5, note: "캠프 메뉴 '장비 변경'에 커서" },
      { do: "key", key: "Space", expect: "titles 장비 변경", note: "장비 변경" },
    ],
  });
  steps.push({ do: "wait", expect: SLOT_LIST, timeout: 2, note: "장비 칸 목록" });

  // 1. 무기
  if (run.weapon) {
    const t = WEAPON_TYPE_SCREEN.indexOf(run.weapon.kind);
    steps.push(toSlot(0, "메인 무기"));
    steps.push({ do: "key", key: "Space", expect: TYPE_LIST, note: "무기종 목록" });
    steps.push({ do: "seek", match: TYPE_LIST, target: t, cols: 2, note: `무기종 ${run.weapon.kind}` });
    steps.push({ do: "wait", expect: `SCG_List06/\\S+ \\{SELECT\\}[^\\n]*= ${esc(run.weapon.kind)}`, timeout: 1, note: "무기종 이름 확인" });
    steps.push(openBox("무기 상자"));
    steps.push(...boxPick(run.weapon.index, run.weapon.name, esc(run.weapon.name), "무기"));
    steps.push(...equipSpace(run.weapon.name, "무기"));
    steps.push({ do: "key", key: "Escape", times: 2, gap: 0.35, expect: SLOT_LIST, note: "상자·무기종 닫기" });
  }

  // 2. 방어구
  for (const a of run.armor) {
    steps.push(toSlot(EQUIP_ROW[a.part], a.part));
    steps.push(openBox(`${a.part} 상자`));
    steps.push(...boxPick(a.index, a.name, esc(a.name), a.part));
    steps.push(...equipSpace(a.name, a.part));
    steps.push({ do: "key", key: "Escape", expect: SLOT_LIST, note: "상자 닫기 (두 번 누르면 벗겨짐)" });
  }

  // 3. 호석: 가장 드문 스킬로 거른 뒤 예상 칸부터 스킬 글자로 확인
  const t = run.talisman;
  if (t && t.filterSkill) {
    const skillRe = "detail [^\\n]*skills:" + t.skills.map((s) => `(?=[^\\n]*${esc(s.nameKo ?? "?")} Lv ${s.level})`).join("");
    // 스킬이 같은 호석끼리 슬롯 수가 다르면 슬롯 수도 본다 (세부 정보 slots00 = 커서, slots02 = 장착, 2026-12-20)
    const slotRe = (g: string) => (t.bySlots && t.slotCount != null ? `(?=[^\\n]*slots${g}: ${t.slotCount}\\b)` : "");
    steps.push(toSlot(7, "호석"));
    steps.push(openBox("호석 상자"));
    // 상자는 지금 낀 호석 칸에서 열린다(호석은 무기와 달리 {SELECT} 로 보임) → 연 직후 장착 호석(Group02)이 있고 커서 스킬이 목표와 같으면 바꾸지 않고 닫는다. 장착 중인 칸에서 Space = 벗기기
    const talismanSteps: Step[] = [];
    steps.push({ do: "sleep", sec: 0.4, note: "호석 세부 정보 기다리기" });
    steps.push({ do: "unless", match: skillRe.replace("detail ", "detail PNL_Group02: ") + slotRe("02"), note: "호석: 이미 목표 호석이면 건너뜀", steps: talismanSteps });
    steps.push({ do: "key", key: "Escape", expect: SLOT_LIST, note: "상자 닫기" });
    const push = (...x: Step[]) => talismanSteps.push(...x);
    push({
      do: "unless", match: `sort=${esc(t.filterSkill)}`, note: `호석 거르기: ${t.filterSkill}`,
      steps: [
        // X 가 상자 열린 직후엔 씹힐 때가 있음 (2026-12-20 13세트 시험 2번째에서 멈춤) → 메뉴가 뜰 때까지 다시 누름
        { do: "until", key: "X", match: "Item_\\d+ \\{SELECT\\}", max: 3, settle: 0.8, note: "조건 정렬" },
        // 조건 정렬 항목은 상자마다 다름 (호석: 희귀도·슬롯 레벨·슬롯 수·즐겨찾기·장비 스킬·기본값) → 글자로 찾는다
        { do: "until", key: "Down", match: "GUI000027 [^\\n]*\\{SELECT\\}[^\\n]*= 장비 스킬", max: 8, note: "장비 스킬" },
        { do: "key", key: "Space", after: 0.6, note: "스킬 목록" },
        // 스킬 목록: 한 페이지 16줄, 줄 번호(Item_N)는 페이지마다 0부터, 페이지 표시 "page N/8 (GUI000027 PNL_Group01)" (2026-12-19 확인)
        ...(t.filterIndex !== null && t.filterIndex >= 0
          ? [
              { do: "page", match: "page (\\d+)/\\d+ \\(GUI000027 PNL_Group01\\)", missing: 1, target: Math.floor(t.filterIndex / 16) + 1, next: "D", prev: "A", note: `스킬 목록 ${Math.floor(t.filterIndex / 16) + 1}페이지` },
              { do: "seek", match: "GUI000027 PNL_Group01/FSL_List01/Item_(\\d+) \\{SELECT\\}", target: t.filterIndex % 16, max: 20, note: `${(t.filterIndex % 16) + 1}번째 줄` },
              // 예상 줄이 한두 줄 밀릴 때가 있어(2026-12-24 용 내성: 예상 12번째 줄이 완전 충전) 글자가 맞을 때까지 그 페이지를 아래로 훑고, 없으면 다음 페이지로
              { do: "find", match: `GUI000027 PNL_Group01/FSL_List01/Item_\\d+ \\{SELECT\\}[^\\n]*= ${esc(t.filterSkill)}( \\||\\r?\\n)`, rowKey: "Down", pageKey: "D", rows: 16, pages: 9, note: `스킬 ${t.filterSkill} 확인` },
            ]
          : [{ do: "find", match: `GUI000027 PNL_Group01/FSL_List01/Item_\\d+ \\{SELECT\\}[^\\n]*= ${esc(t.filterSkill)}( \\||\\r?\\n)`, rowKey: "Down", pageKey: "D", rows: 16, pages: 9, note: `스킬 ${t.filterSkill}` }]),
        { do: "key", key: "Space", expect: `sort=${esc(t.filterSkill)}`, note: "거르기" },
        { do: "key", key: "Escape", times: 2, gap: 0.35, expect: BOX, note: "스킬 목록·조건 정렬 닫기" },
      ],
    });
    push({ do: "page", match: BOX_PAGE, missing: 1, target: 1, next: "E", prev: "Q", note: "거른 상자 1페이지" });
    const at = Math.max(0, t.at);
    // 예상 칸부터 앞뒤로 훑는다 (고정 호석 때문에 한두 칸 밀릴 수 있음)
    // 예상이 크게 빗나갈 때도 있어(2026-12-20 셀레기용 랜스: ±3 밖) 거른 호석 전부를 가까운 칸부터 훑는다 (고정 호석 몫으로 2칸 여유)
    const last = Math.min(54, Math.max(at + 4, (t.filterCount ?? 0) + 2));
    const order = Array.from({ length: last }, (_, i) => i).sort((x, y) => Math.abs(x - at) - Math.abs(y - at) || y - x);
    push({ do: "scan", match: BOX, cells: order, cols: 6, expect: skillRe + slotRe("00"), note: `호석 찾기 (예상 ${Math.floor(at / 6) + 1}행 ${(at % 6) + 1}열)` });
    if (t.sameSkills > 1 && !t.bySlots) {
      warnings.push(`스킬이 같은 호석이 ${t.sameSkills}개 있어요. 슬롯 모양은 화면 글자로 구별이 안 되니 장착 뒤 장식주 단계에서 확인해요.`);
    }
    push({ do: "key", key: "Space", after: 0.5, note: "호석 장착" });
  }

  // 4. 장식주
  if (run.decos.length) {
    steps.push({ do: "key", key: "Right", hold: 0.2, expect: EDIT, note: "장식주 편집 화면" });
    if (run.removeAll) steps.push({ do: "hand", note: "장식품 모두 해제 (아직 자동화 안 함): R → 장식품 모두 해제", expect: EDIT, timeout: 5 });
    // 재고에서 넣는 칸을 먼저 하고, 다른 장비에서 빼 와야 하는 칸은 끝에 모아서 멈춘다 (빼 오기는 아직 자동 아님)
    const later: string[] = [];
    for (const d of run.decos) {
      const label = `${d.editIndex + 1}번째 줄 ${d.want}`;
      if (d.donor || d.listIndex === null) {
        later.push(`${label} (${d.donor ? `${d.donor} 에서 빼 오기` : "목록 위치 모름"})`);
        continue;
      }
      steps.push({ do: "seek", match: EDIT, target: d.editIndex, max: 30, note: `편집 ${label}` });
      const page = Math.floor(d.listIndex / 12) + 1;
      const line = (d.listIndex % 12) + 1;
      // 다른 장식주가 들어 있는 칸은 목록에서 골라도 바뀌지 않았다(2026-12-19 화염-속회주 → 공격주Ⅲ 실패) → 먼저 X 로 해제해 빈 칸으로
      const editCell = `SCG_List03/${d.editIndex === 0 ? "ITM_\\w+" : `item${d.editIndex}`}`;
      steps.push({
        do: "unless", match: `${editCell} \\{SELECT\\} @[\\d,]+\\r?\\n`, note: "빈 칸이 아니면 해제",
        steps: [{ do: "key", key: "X", expect: `${editCell} \\{SELECT\\} @[\\d,]+\\r?\\n`, timeout: 2, note: `${d.editIndex + 1}번째 줄 장식주 해제` }],
      });
      steps.push({ do: "key", key: "Space", expect: "PNL_Group12/FSL_List01", note: "장식품 BOX" });
      // 정렬이 '기본'이 아니면(스킬로 거른 채 남아 있음) X → 기본값으로 되돌리기
      steps.push({
        do: "unless", match: "sort=기본", note: "정렬 기본으로",
        steps: [
          { do: "key", key: "X", after: 0.6, note: "조건 정렬" },
          { do: "until", key: "Down", match: "\\{SELECT\\}[^\\n]*= 기본값으로 되돌리기", max: 8, note: "기본값으로 되돌리기" },
          { do: "key", key: "Space", expect: "sort=기본", timeout: 2, note: "정렬 기본" },
          { do: "until", key: "Escape", match: `^(?![\\s\\S]*GUI000027)[\\s\\S]*PNL_Group12/FSL_List01`, max: 2, settle: 0.3, note: "조건 정렬 창 닫기" },
        ],
      });
      steps.push({ do: "page", match: "page (\\d+)/\\d+ \\(GUI080001 PNL_Group12\\)", missing: 1, target: page, next: "D", prev: "A", note: `목록 ${page}페이지` });
      steps.push({ do: "pick", x: 300, ys: decoRowYs(line - 1), expect: DECO_ITEM(d.want), timeout: 0.7, note: `목록 ${line}번째 줄 ${d.want}` });
      steps.push({ do: "key", key: "Space", expect: `SCG_List03/${d.editIndex === 0 ? "ITM_\\w+" : `item${d.editIndex}`} \\{SELECT\\}[^\\n]*= ${esc(d.want)}`, timeout: 3, note: `${label} 장착` });
    }
    // 빼 오기는 아직 자동이 아니라 손으로: 실행 스크립트가 소리를 내고 기다렸다가, 사용자가 끝내면 편집 화면인지 확인하고 이어서 (2026-12-20)
    if (later.length) steps.push({ do: "hand", note: `손으로 할 장식주: ${later.join(", ")}`, expect: EDIT, timeout: 5 });
    steps.push({ do: "key", key: "Left", hold: 0.2, expect: SLOT_LIST, note: "편집 화면 나오기" });
  }

  // 5. 확인용 덤프 (F9)
  steps.push({ do: "key", key: "F9", after: 1.5, note: "장착 덤프(equipped.json)" });

  // 6. 마이 세트 등록
  if (opts.slot) {
    const slot = opts.slot;
    const name = (opts.name ?? build.name).trim();
    // 고른 번호가 차 있으면 같은 페이지에서 다음 빈칸을 찾는다. 몇 번에 등록될지 모르므로 뒤 단계는 번호를 고정하지 않는다
    // (2026-12-24: 55번이 차 있어 56번에 등록됐는데 이름 확인이 55번을 기다리다 저장 전에 멈춤)
    const mySetRow = (want: string) => `PNL_maysetMenu/SCL_List00/\\S+ \\{SELECT\\}[^\\n]*= ${want}\\| \\d+`;
    steps.push({ do: "key", key: "Shift", expect: "PNL_maysetMenu", note: "마이 세트 목록" });
    steps.push({ do: "page", match: "page (\\d+)/\\d+ \\(GUI080004", missing: 1, target: Math.ceil(slot / 10), next: "D", prev: "A", note: `마이 세트 ${Math.ceil(slot / 10)}페이지` });
    steps.push({ do: "seek", match: MYSET, target: (slot - 1) % 10, note: `${slot}번` });
    steps.push({ do: "until", key: "Down", match: mySetRow("------ "), max: 9 - ((slot - 1) % 10), note: `${slot}번부터 다음 빈칸 찾기` });
    steps.push({ do: "key", key: "R", expect: "GUI000007 [^\\n]*\\{SELECT\\}[^\\n]*= 장비 등록", note: "서브 메뉴" });
    steps.push({ do: "key", key: "Space", expect: "GUI000003 [^\\n]*= 네", note: "장비 등록 확인창" });
    steps.push({ do: "key", key: "F", expect: mySetRow("(?!------)[^\\n|]+"), timeout: 3, note: "등록" });
    steps.push({ do: "key", key: "R", expect: "GUI000007", note: "서브 메뉴" });
    steps.push({ do: "until", key: "Down", match: "GUI000007 [^\\n]*\\{SELECT\\}[^\\n]*= 명칭 변경", max: 6, note: "명칭 변경" });
    steps.push({ do: "key", key: "Space", after: 0.8, note: "명칭 변경 열기" });
    steps.push({ do: "unless", match: "input=", note: "안내창이 뜨면 F", steps: [{ do: "key", key: "F", expect: "input=", timeout: 2, note: "안내창 닫기" }] });
    steps.push({ do: "key", key: "BackSpace", times: 14, gap: 0.05, hold: 0.06, after: 0.3, note: "이름 지우기" });
    steps.push({ do: "type", text: name, expect: `input=${esc(name.slice(0, 6))}`, timeout: 2, note: `이름 입력: ${name}` });
    steps.push({ do: "until", key: "Return", match: mySetRow(`${esc(name.slice(0, 6))}[^\\n|]*`), max: 4, note: "이름 확정 (IME 때문에 여러 번 필요할 수 있음)" });
    // 마이 세트 창이 떠 있는 동안에도 장비 칸 커서가 보이므로, 마이 세트 창이 사라진 것까지 확인한다
    steps.push({ do: "key", key: "Escape", expect: `^(?![\\s\\S]*PNL_maysetMenu)[\\s\\S]*${SLOT_LIST}`, note: "마이 세트 닫기" });
  }

  // 7. 게임 저장
  if (opts.save) {
    // 장비 변경 → 캠프 메뉴 → 필드 → 시작 메뉴: 화면 전환이 느릴 수 있어 Esc 하나마다 화면이 바뀌길 기다린다
    steps.push({ do: "until", key: "Escape", match: "titles 베이스캠프 메뉴\\r?\\n", max: 3, settle: 0.4, note: "장비 변경 닫기" });
    steps.push({ do: "until", key: "Escape", match: "GUI030000 ", max: 6, settle: 0.6, note: "캠프 메뉴 닫고 시작 메뉴 열기" });
    // 시작 메뉴 탭(SCG_00/itemN): 열릴 때마다 탭이 다를 수 있음. 저장이 있는 탭 = item4 (2026-12-19 확인, item3 = 커뮤니케이션)
    steps.push({ do: "seek", match: "GUI030000 PNL_Group00/ICL_List00/SCG_00/(?:item(\\d+)|ITM_\\w+) \\{SELECT\\}", target: 4, next: "E", prev: "Q", max: 8, note: "시스템 탭" });
    steps.push({ do: "until", key: "Down", match: "SCL_list_Main/\\S+ \\{SELECT\\}[^\\n]*= 저장\\r?\\n", max: 12, note: "저장" });
    steps.push({ do: "key", key: "Space", expect: "GUI000003 [^\\n]*= 네", note: "저장 확인창" });
    steps.push({ do: "key", key: "F", expect: "DISABLE_SELECT\\}[^\\n]*= 저장", timeout: 4, note: "저장 시작" });
    steps.push({ do: "wait", expect: "SCL_list_Main/\\S+ \\{SELECT\\} [^\\n]*= 저장\\r?\\n", timeout: 40, note: "저장 끝 (약 13초)" });
    steps.push({ do: "key", key: "Escape", after: 0.5, note: "시작 메뉴 닫기" });
  }

  return { name: build.name, frame: { w: 1456, h: 819 }, steps, warnings };
}

type RunPlan = ReturnType<typeof makeRunPlan>;

/** 여러 세트 계획을 하나로: 세트마다 시작 단계(Esc 로 장비 칸 목록까지)가 있어서 그대로 이어 붙이면 된다 */
export function joinPlans(plans: RunPlan[]): RunPlan {
  const steps: Step[] = [];
  plans.forEach((p, i) => {
    steps.push({ do: "sleep", sec: 0.3, note: `── ${i + 1}/${plans.length} ${p.name} ──` });
    steps.push(...p.steps);
  });
  return { name: plans.map((p) => p.name).join(" + "), frame: plans[0].frame, steps, warnings: plans.flatMap((p) => p.warnings.map((w) => `${p.name}: ${w}`)) };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (k: string) => {
    const i = args.indexOf(k);
    if (i < 0) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const save = args.includes("--save");
  if (save) args.splice(args.indexOf("--save"), 1);
  const slot = flag("--slot");
  // --from N: 앞 N-1 세트는 이미 끝났다고 보고(상자만 그만큼 진행) N번째 세트부터 계획 (멈춘 곳에서 이어 하기)
  const from = Number(flag("--from") ?? 1);
  const name = flag("--name");
  const [buildsPath, boxPath, talismansPath, ...wanted] = args;
  if (!buildsPath || !boxPath || !talismansPath) {
    console.error('node scripts/equip-plan.ts <wilds-sim-builds.json> <box.json> <talismans.json> ["세팅 이름" ...] [--slot N] [--name 이름] [--save]');
    console.error("  세팅 이름을 여러 개 주면 차례로 끼우고, --slot N 부터 한 칸씩 마이 세트에 등록, --save 는 맨 끝에 한 번만");
    process.exit(1);
  }
  const builds = JSON.parse(readFileSync(buildsPath, "utf8")) as BuildsFileV1;
  let box = JSON.parse(readFileSync(boxPath, "utf8"));
  const artian = (JSON.parse(readFileSync(talismansPath, "utf8")) as { artian?: [] }).artian ?? [];
  const list = wanted.length ? wanted.map((w) => builds.builds.find((b) => b.name === w) ?? (() => { throw new Error(`세팅 "${w}" 없음`); })()) : [builds.builds.find((b) => b.current) ?? builds.builds[0]];
  if (name && list.length > 1) throw new Error("--name 은 세트 하나일 때만 (여러 개면 세팅 이름 그대로)");
  const data = JSON.parse(readFileSync(new URL("../public/data/wilds-data.json", import.meta.url), "utf8"));
  const game = gameInfo(data);
  const plans = list.flatMap((build, i) => {
    // 앞 세트를 끼운 뒤의 상자(장식주 재고·배치)로 다음 세트를 계획한다
    const guide = makeGuide(build, box, artian, game);
    box = guide.next;
    if (i + 1 < from) return [];
    const plan = makeRunPlan(build, guide.run, { slot: slot ? Number(slot) + i : undefined, name, save: save && i === list.length - 1 });
    for (const w of [...guide.warnings, ...plan.warnings]) console.error(`확인(${build.name}): ${w}`);
    return [plan];
  });
  const out = plans.length === 1 ? plans[0] : joinPlans(plans);
  console.log(JSON.stringify(out, null, 1));
}
