import { describe, expect, it } from "vitest";
import { makeGuide, position, screenOrder, slotDeco } from "./equip-guide.ts";

describe("장착 위치 안내", () => {
  it("상자 칸 위치: 6열 × 9행 = 한 페이지 54칸", () => {
    expect(position(0).text).toBe("1페이지 1행 1열");
    expect(position(30).text).toBe("1페이지 6행 1열"); // 2026-12-17 랜스 상자에서 확인한 SIM-03 무기 자리
    expect(position(54).text).toBe("2페이지 1행 1열");
    expect(position(144).text).toBe("3페이지 7행 1열");
  });

  it("화면 순서 = 게임 정렬 번호 → 상자 번호", () => {
    const items = [
      { box: 2089, sortId: 113 }, { box: 1853, sortId: 115 }, { box: 991, sortId: 113 }, { box: 6, sortId: 3 },
    ].map((x) => ({ ...x, kind: "weapon" as const, decorations: [] }));
    expect(screenOrder(items).map((i) => i.box)).toEqual([6, 991, 2089, 1853]);
  });

  it("슬롯 줄에서 장식주 이름", () => {
    expect(slotDeco("③ 공격주Ⅲ【3】")).toBe("공격주Ⅲ【3】");
    expect(slotDeco("방어구② 역습주【2】")).toBe("역습주【2】");
    expect(slotDeco("② (빈 슬롯)")).toBeNull();
  });

  it("장식주: 재고 먼저, 없으면 다른 장비에서 빼 오기", () => {
    const box = {
      format: "wilds-sim-box" as const, dumpedAt: "t",
      decorations: [
        { id: 1, nameKo: "공격주【1】", free: 1, inUse: 0, sortId: 1 },
        { id: 2, nameKo: "간파주【1】", free: 0, inUse: 1, sortId: 2 },
      ],
      items: [
        { box: 10, kind: "armor" as const, part: "head", nameKo: "투구", sortId: 5, decorations: [-1, -1, -1] },
        { box: 11, kind: "armor" as const, part: "chest", nameKo: "갑옷", sortId: 5, decorations: [2, -1, -1] },
      ],
    };
    const sheet = {
      weapon: null, talisman: null, skills: [], bonuses: [], emptySlots: [], defense: { base: 0, max: 0 }, damage: null, problems: [],
      armor: [{ part: "머리", name: "투구", transcended: false, slots: ["① 공격주【1】", "① 간파주【1】"] }],
    };
    const g = makeGuide({ name: "t", favorite: false, sheet, build: {} as never }, box).lines.join("\n");
    expect(g).toContain("머리 → **1페이지 1행 1열**: 투구");
    expect(g).toContain("공격주【1】: 남는 재고에서");
    expect(g).toContain('"장착 중인 장비: 몸통 갑옷"');
  });
});
