import { describe, expect, it } from "vitest";
import { makeRunPlan, WEAPON_TYPE_SCREEN } from "./equip-plan.ts";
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

  it("장식주 목록은 12줄 한 페이지, 빼 오기는 멈춤", () => {
    expect(plan.steps.find((s) => s.note === "목록 3페이지")?.target).toBe(3);
    expect(plan.steps.find((s) => s.note === "목록 1번째 줄 연찬주【1】")?.y).toBe(254);
    expect(plan.steps.some((s) => s.do === "stop" && String(s.note).includes("빼 오기"))).toBe(true);
  });

  it("마이 세트 등록·저장 단계가 들어감", () => {
    expect(plan.steps.find((s) => s.note === "마이 세트 5페이지")?.target).toBe(5);
    expect(plan.steps.find((s) => s.note === "48번")?.target).toBe(7);
    expect(notes).toContain("이름 입력: 테스트 세트");
    expect(notes).toContain("저장 끝 (약 13초)");
  });

  it("정규식이 모두 올바름", () => {
    const all = JSON.stringify(plan.steps);
    for (const m of all.matchAll(/"(?:match|expect)":"((?:[^"\\]|\\.)*)"/g)) expect(() => new RegExp(JSON.parse(`"${m[1]}"`).replace(/\(\?!/g, "(?!"))).not.toThrow();
  });
});
