import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { assignSlots, gameInfo, listPos, makeGuide, position, screenOrder, slotDeco, slotSize } from "./equip-guide.ts";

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
    expect(g).toContain("7번째 줄 (1번 칸): 빈 칸 → **공격주【1】**");
    expect(g).toContain('"장착 중인 장비: 몸통 갑옷" 줄에서 빼 오기');
  });

  it("이미 끼운 장식주는 칸이 달라도 그대로 두고, 나머지만 맞는 칸에", () => {
    expect(assignSlots(["초심주Ⅲ【3】", "공격주Ⅲ【3】", null], ["공격주Ⅲ【3】", "초심주Ⅲ【3】", null], [3, 3, 3])).toEqual(["초심주Ⅲ【3】", "공격주Ⅲ【3】", null]);
    expect(assignSlots([null, "달인주Ⅲ【3】", "공격주Ⅲ【3】"], ["공격주Ⅲ【3】", "초심주Ⅲ【3】", "초심주Ⅲ【3】"], [3, 3, 3])).toEqual(["초심주Ⅲ【3】", "초심주Ⅲ【3】", "공격주Ⅲ【3】"]);
    expect(assignSlots(["혼신주【2】", null], ["내룡주【1】", "역습주【2】"], [2, 1])).toEqual(["역습주【2】", "내룡주【1】"]);
    expect(slotSize("② 역습주【2】")).toBe(2);
  });

  it("거르기 스킬 목록 위치가 게임 화면과 같다 (2026-12-17 확인)", () => {
    const g = gameInfo(JSON.parse(readFileSync(new URL("../public/data/wilds-data.json", import.meta.url), "utf8")));
    expect(listPos(g.weaponSkills, "공격")).toBe("1페이지 7번째");
    expect(listPos(g.weaponSkills, "슈퍼회심")).toBe("2페이지 15번째");
    expect(listPos(g.talismanSkills, "도전자")).toBe("2페이지 3번째");
    expect(listPos(g.talismanSkills, "약점 특효")).toBe("5페이지 5번째");
    expect(g.weaponSkills.length).toBeLessThanOrEqual(64); // 무기 장식주 거르기 4페이지
    expect(g.deco.get("전개주【3】")).toEqual({ kind: "armor", size: 3 });
  });

  it("방어구 장식주 목록(정렬 기본) = 칸 크기 이하, 큰 것 → 정렬 번호, 재고 있는 것만", () => {
    const g = gameInfo(JSON.parse(readFileSync(new URL("../public/data/wilds-data.json", import.meta.url), "utf8")));
    const box = {
      format: "wilds-sim-box" as const, dumpedAt: "t",
      decorations: [
        { id: 1, nameKo: "반공주【3】", free: 5, inUse: 0, sortId: 301 },
        { id: 2, nameKo: "통격주【3】", free: 0, inUse: 1, sortId: 901 },
        { id: 3, nameKo: "역상주【2】", free: 5, inUse: 0, sortId: 201 },
        { id: 4, nameKo: "역습주【2】", free: 5, inUse: 0, sortId: 601 },
        { id: 5, nameKo: "공격주Ⅱ【2】", free: 5, inUse: 0, sortId: 102 },
      ],
      items: [{ box: 10, kind: "armor" as const, part: "chest", nameKo: "갑옷", sortId: 5, decorations: [2, -1, -1] }],
    };
    const sheet = {
      weapon: null, talisman: null, skills: [], bonuses: [], emptySlots: [], defense: { base: 0, max: 0 }, damage: null, problems: [],
      armor: [{ part: "몸통", name: "갑옷", transcended: false, slots: ["③ 통격주【3】", "② 역습주【2】"] }],
    };
    const text = makeGuide({ name: "t", favorite: false, sheet, build: {} as never }, box, [], g).lines.join("\n");
    // 3칸 목록: 반공주, (통격주는 재고 0이라 없음), 역상주, 역습주 → 역습주는 3번째. 2칸에 넣으면 역상주, 역습주 → 2번째
    expect(text).toContain("11번째 줄 (2번 칸): 빈 칸 → **역습주【2】**: 목록(정렬 기본) **1페이지 2번째** 줄");
    expect(text).not.toContain("10번째 줄");
  });
  it("빼 오기가 많으면 먼저 모두 해제를 권한다 (고른 장비끼리 장식주를 주고받을 때)", () => {
    // 머리·몸통에 서로의 장식주가 끼워져 있고 재고는 없음 → 줄마다 바꾸면 빼 오기 확인이 2번, 모두 해제하면 바로 채움
    const box = {
      format: "wilds-sim-box" as const, dumpedAt: "t",
      decorations: [
        { id: 1, nameKo: "공격주【1】", free: 0, inUse: 1, sortId: 1 },
        { id: 2, nameKo: "간파주【1】", free: 0, inUse: 1, sortId: 2 },
      ],
      items: [
        { box: 10, kind: "armor" as const, part: "head", nameKo: "투구", sortId: 5, decorations: [2, -1, -1] },
        { box: 11, kind: "armor" as const, part: "chest", nameKo: "갑옷", sortId: 6, decorations: [1, -1, -1] },
      ],
    };
    const sheet = {
      weapon: null, talisman: null, skills: [], bonuses: [], emptySlots: [], defense: { base: 0, max: 0 }, damage: null, problems: [],
      armor: [
        { part: "머리", name: "투구", transcended: false, slots: ["① 공격주【1】"] },
        { part: "몸통", name: "갑옷", transcended: false, slots: ["① 간파주【1】"] },
      ],
    };
    const g = makeGuide({ name: "t", favorite: false, sheet, build: {} as never }, box).lines.join("\n");
    expect(g).toContain("먼저 모두 해제");
    expect(g).not.toContain("빼 오기");
    expect(g).toContain("7번째 줄 (1번 칸): 빈 칸 → **공격주【1】**");
  });
  it("같은 장식주는 몰아 넣는 순서를 따로 적는다", () => {
    const box = {
      format: "wilds-sim-box" as const, dumpedAt: "t",
      decorations: [{ id: 1, nameKo: "공격주【1】", free: 3, inUse: 0, sortId: 1 }],
      items: [{ box: 10, kind: "armor" as const, part: "head", nameKo: "투구", sortId: 5, decorations: [-1, -1, -1] }],
    };
    const sheet = {
      weapon: null, talisman: null, skills: [], bonuses: [], emptySlots: [], defense: { base: 0, max: 0 }, damage: null, problems: [],
      armor: [{ part: "머리", name: "투구", transcended: false, slots: ["① 공격주【1】", "① 공격주【1】"] }],
    };
    const g = makeGuide({ name: "t", favorite: false, sheet, build: {} as never }, box).lines.join("\n");
    expect(g).toContain("빠른 순서: 같은 장식주 몰아 넣기");
    expect(g).toContain("**공격주【1】** ×2: 7번째, 8번째 줄");
  });
});
