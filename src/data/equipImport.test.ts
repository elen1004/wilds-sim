// 내보내기 파일 version 2 의 아티아 무기·한계돌파 읽기.
// 상자 값은 실제 장비 덤프(2026-12-16, 빌드 6 장착 상태)에서 가져온 것.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GameData } from "./schema.ts";
import { importEquipment } from "./equipImport.ts";

const data = JSON.parse(readFileSync(join(process.cwd(), "public/data/wilds-data.json"), "utf8")) as GameData;
const pieceName = (id: number) => data.armor.find((p) => p.id === id)?.name.ko;
const weaponName = (id: number) => data.weapons.find((w) => w.id === id)?.name.ko;
const skillName = (id: number | null) => (id === null ? null : data.skills.find((s) => s.id === id)?.name.ko);

const file = {
  format: "wilds-sim-talismans",
  version: 2,
  talismans: [],
  crafted: [],
  artian: [
    {
      box: 1530, weaponType: 1, weaponId: 96, nameKo: "파멸의 키리에베르도", attack: 226, affinity: 5,
      element: "fire", elementValue: 45, slots: [3, 3, 3],
      skills: [{ id: 1, nameKo: "거극룡의 묵시록" }, { id: 2, nameKo: "수호룡의 맥동" }, { id: 3, nameKo: "공격", level: 1 }],
    },
    { box: 1465, weaponType: 4, weaponId: 85, nameKo: "금계의 데스반켈", attack: 239, affinity: 0, element: "dragon", elementValue: 35,
      skills: [{ id: 179, nameKo: "모피의 고양" }, { id: 194, nameKo: "흑식룡의 힘" }] }, // MHDB 에 없는 번호 → 같은 이름으로
    { box: 2000, weaponType: 4, weaponId: 998, nameKo: "처음 보는 고마 해머", attack: 240, skills: [{ id: 240, nameKo: "거극룡의 묵시록" }] }, // 이름도 없음 → 대신할 고마 해머
    { box: 3000, weaponType: 4, weaponId: 999, nameKo: "아티아 해머", attack: 250, skills: [{ id: 1, nameKo: "공격" }] }, // 시리즈·그룹 스킬 없음 → R8 아티아 대표 무기
    { box: 674, weaponType: 1, weaponId: 1, attack: 180, skills: [] }, // R7 아티아Ⅱ 같은 MHDB 일반 무기 → 건너뜀
    { box: 9, weaponType: 99, weaponId: 1 },
  ],
  transcended: [
    { box: 261, series: 84, seriesFixed: 1725739136, part: 0 }, // 호뢰악룡헬름β
    { box: 458, series: 165, seriesFixed: 12183, part: 1 }, // 미츠네메일β
    { box: 1587, series: 168, seriesFixed: 2561, part: 2 }, // 고그암α (R8: "+" 표시만)
    { box: 5, series: 1, seriesFixed: 123, part: 0 },
  ],
};

describe("장비 가져오기 (version 2)", () => {
  it("고마 아티아는 최종값과 시리즈·그룹 스킬을, R8 아티아는 무기종 대표 무기로 읽는다", () => {
    const r = importEquipment(file, data)!;
    expect(r.artian.map((a) => weaponName(a.weaponId))).toEqual(["파멸의 키리에베르도", "금계의 데스반켈", "금계의 데스반켈", "아티아 해머 (R8)"]);
    const [gogma, byName, standIn, r8] = r.artian;
    expect(gogma).toMatchObject({ attack: 226, affinity: 5, element: { type: "fire", value: 450 }, box: 1530 });
    expect([skillName(gogma.setSkill), skillName(gogma.groupSkill)]).toEqual(["거극룡의 묵시록", "수호룡의 맥동"]);
    expect(byName).toMatchObject({ attack: 239, element: { type: "dragon", value: 350 }, memo: "" });
    expect([skillName(byName.setSkill), skillName(byName.groupSkill)]).toEqual(["흑식룡의 힘", "모피의 고양"]);
    expect(standIn.memo).toBe("처음 보는 고마 해머");
    expect(r8).toMatchObject({ attack: 250, element: null, setSkill: null, groupSkill: null });
    expect(r.problems.some((p) => p.box === 9 && p.severity === "error")).toBe(true);
  });

  it("한계돌파는 슬롯이 늘어나는 방어구만 넣고, R8 '+' 는 따로 센다", () => {
    const r = importEquipment(file, data)!;
    expect(r.transcended.map(pieceName).sort()).toEqual(["미츠네메일β", "호뢰악룡헬름β"].sort());
    expect(r.transcendedOther).toBe(1);
    expect(r.problems.some((p) => p.box === 5)).toBe(true);
  });

  it("다시 가져올 때 같은 상자·같은 무기면 uid·메모를 이어 쓴다", () => {
    const first = importEquipment(file, data)!;
    const prev = first.artian.map((a, i) => ({ ...a, memo: `메모${i}` }));
    const again = importEquipment(file, data, prev)!;
    expect(again.artian.map((a) => a.uid)).toEqual(first.artian.map((a) => a.uid));
    expect(again.artian[0].memo).toBe("메모0");
  });

  it("version 1 파일이면 null", () => {
    expect(importEquipment({ format: "wilds-sim-talismans", version: 1, talismans: [], crafted: [] }, data)).toBeNull();
  });
});
