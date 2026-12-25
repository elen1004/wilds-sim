import { describe, expect, it } from "vitest";
import { decoRowYs, joinPlans, makeRunPlan, WEAPON_TYPE_SCREEN } from "./equip-plan.ts";
import { nextBox } from "./equip-guide.ts";
import type { RunInfo } from "./equip-guide.ts";

const build = { name: "테스트 세트" } as Parameters<typeof makeRunPlan>[0];
const run: RunInfo = {
  weapon: { kind: "한손검", index: 26, name: "파멸의 키리에베르도" },
  armor: [{ part: "머리", index: 90, name: "슈바르카헬름γ" }],
  talisman: { equipped: false, skills: [{ nameKo: "공격", level: 3 }], filterSkill: "약점 특효", filterIndex: 70, at: 3, sameSkills: 1 },
  removeAll: false,
  decos: [
    { editIndex: 7, want: "연찬주【1】", listIndex: 24, donor: null },
    { editIndex: 12, want: "전개주【3】", listIndex: null, donor: "머리 무언가" },
  ],
};

describe("실행 계획", () => {
  const plan = makeRunPlan(build, run, { slot: 48, save: true });
  const notes = plan.steps.map((s) => s.note);

  it("무기종 목록 순서는 화면 순서", () => {
    expect(WEAPON_TYPE_SCREEN.indexOf("한손검")).toBe(2);
    expect(plan.steps.find((s) => s.note === "무기종 한손검")?.target).toBe(2);
  });

  it("상자 칸은 페이지 + 페이지 안 칸 번호", () => {
    expect(plan.steps.find((s) => s.note === "머리 상자 2페이지")?.target).toBe(2);
    expect(plan.steps.find((s) => s.note === "머리 7행 1열")?.target).toBe(36);
  });

  it("장식주 목록은 12줄 한 페이지, 빼 오기는 손으로", () => {
    expect(plan.steps.find((s) => s.note === "목록 3페이지")?.target).toBe(3);
    expect(plan.steps.find((s) => s.note === "목록 1번째 줄 연찬주【1】")?.ys).toEqual([258, 246, 270, 282, 294]); // 줄 가운데부터 위아래로 촘촘히, 목록 밖은 없음
    expect(plan.steps.some((s) => s.do === "hand" && String(s.note).includes("빼 오기"))).toBe(true);
  });

  it("장식주 목록 줄마다 첫 후보가 그 줄에 닿음 (2026-12-23 5120×2160 기록: 10번째 줄에서 멈춤)", () => {
    // 그날 마우스 y → 화면에서 고른 줄: 558 → 11번째, 524 → 9번째, 593 → 12번째, 490 → 8번째, 455 → 7번째, 386 → 5번째
    const rowAt = (y: number) => Math.floor((y - 242.5) / 31.5);
    expect([558, 524, 593, 490, 455, 386].map(rowAt)).toEqual([10, 8, 11, 7, 6, 4]);
    for (let row = 0; row < 12; row++) expect(rowAt(decoRowYs(row)[0])).toBe(row);
  });

  it("호석 거르기 스킬은 예상 줄에 없으면 글자로 찾음 (2026-12-24: 용 내성 예상 줄이 완전 충전이라 멈춤)", () => {
    const all = (steps: Record<string, unknown>[]): Record<string, unknown>[] => steps.flatMap((s) => [s, ...all((s.steps as Record<string, unknown>[]) ?? [])]);
    const find = all(plan.steps).find((s) => s.note === "스킬 약점 특효 확인");
    expect(find?.do).toBe("find");
    const re = new RegExp(String(find?.match));
    const row = (skill: string) => `focus GUI000027 PNL_Group01/FSL_List01/Item_11 {SELECT} @0,483 = ${skill}\n`;
    expect([re.test(row("완전 충전")), re.test(row("약점 특효"))]).toEqual([false, true]);
  });

  it("마이 세트 등록·저장 단계가 들어감", () => {
    expect(plan.steps.find((s) => s.note === "마이 세트 5페이지")?.target).toBe(5);
    expect(plan.steps.find((s) => s.note === "48번")?.target).toBe(7);
    expect(notes).toContain("이름 입력: 테스트 세트");
    expect(notes).toContain("저장 끝 (약 13초)");
  });

  it("고른 번호가 차 있으면 다음 빈칸에 등록하고, 등록·이름 확인은 번호를 가리지 않음 (2026-12-24: 55번이 차 있어 저장 전에 멈춤)", () => {
    const row = (name: string, no: number) => `focus GUI080004 PNL_Group00/PNL_maysetMenu/SCL_List00/item${(no - 1) % 10} {SELECT} @0,325 = ${name} | ${no}\n`;
    const re = (key: "match" | "expect", note: string) => new RegExp(String(plan.steps.find((s) => String(s.note).startsWith(note))?.[key]));
    const blank = re("match", "48번부터 다음 빈칸 찾기");
    expect([blank.test(row("앙심 건랜스", 48)), blank.test(row("------", 48)), blank.test(row("------", 49))]).toEqual([false, true, true]);
    expect(plan.steps.find((s) => s.note === "48번부터 다음 빈칸 찾기")?.max).toBe(2); // 같은 페이지(41~50) 안에서만
    const added = re("expect", "등록");
    expect([added.test(row("------", 49)), added.test(row("마이 세트", 49))]).toEqual([false, true]);
    const named = re("match", "이름 확정");
    expect([named.test(row("마이 세트", 49)), named.test(row("테스트 세트", 49))]).toEqual([false, true]);
  });

  it("정규식이 모두 올바름", () => {
    const all = JSON.stringify(plan.steps);
    for (const m of all.matchAll(/"(?:match|expect)":"((?:[^"\\]|\\.)*)"/g)) expect(() => new RegExp(JSON.parse(`"${m[1]}"`).replace(/\(\?!/g, "(?!"))).not.toThrow();
  });
});

describe("여러 세트 이어서", () => {
  it("다음 세트용 상자: 장착 표시·장식주·재고가 끼운 뒤로 바뀜", () => {
    const box = {
      format: "wilds-sim-box" as const,
      dumpedAt: "x",
      items: [
        { box: 1, kind: "armor" as const, part: "head", decorations: [10, -1], equipped: 1 },
        { box: 2, kind: "armor" as const, part: "head", decorations: [-1, -1] },
      ],
      decorations: [
        { id: 10, nameKo: "가주", free: 0, inUse: 1, sortId: 1 },
        { id: 20, nameKo: "나주", free: 3, inUse: 0, sortId: 2 },
      ],
    };
    const next = nextBox(box, [box.items[1]], new Map([[2, [20, 20]]]), new Map([[10, 0], [20, 1]]));
    expect(next.items[0].equipped).toBeUndefined();
    expect(next.items[1].equipped).toBe(1);
    expect(next.items[1].decorations).toEqual([20, 20]);
    expect(next.decorations[1]).toMatchObject({ free: 1, inUse: 2 });
    expect(box.items[1].decorations).toEqual([-1, -1]); // 원본은 그대로
  });

  it("계획 잇기: 세트마다 시작 단계가 들어가고 저장은 맨 끝 한 번", () => {
    const a = makeRunPlan({ name: "A" } as typeof build, run, { slot: 50 });
    const b = makeRunPlan({ name: "B" } as typeof build, run, { slot: 51, save: true });
    const j = joinPlans([a, b]);
    expect(j.name).toBe("A + B");
    expect(j.steps.filter((s) => s.note === "장비 칸 목록까지 돌아가기")).toHaveLength(2);
    expect(j.steps.filter((s) => s.note === "저장 확인창")).toHaveLength(1);
    expect(j.steps.length).toBe(a.steps.length + b.steps.length + 2);
  });
});
