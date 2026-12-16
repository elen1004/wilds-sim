import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GameData } from "../data/schema.ts";
import { emptyBuild, makeIndex } from "./build.ts";
import type { Build } from "./build.ts";
import { buildsFromFile, buildsToFile, describeBuild, exportFileName, mergeImported, sheetToText } from "./buildExport.ts";
import { newProfile } from "./profile.ts";
import { addSaved } from "./savedBuilds.ts";

const data = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8")) as GameData;
const ix = makeIndex(data);
const profile = newProfile("나");

const weapon = data.weapons.find((w) => w.slots.length >= 1 && !w.artianR8)!;
const wdeco = data.decorations.find((d) => d.kind === "weapon" && d.slot <= weapon.slots[0])!;
const head = data.armor.find((a) => a.part === "head" && a.slots.length >= 2)!;
const adeco = data.decorations.find((d) => d.kind === "armor" && d.slot <= head.slots[0])!;
const charm = data.charms[0];

function sample(): Build {
  return {
    ...emptyBuild(),
    weaponId: weapon.id,
    weaponDecorations: [wdeco.id],
    armor: { head: { pieceId: head.id, transcended: false, decorations: [adeco.id] } },
    talisman: { kind: "crafted", charmId: charm.id },
  };
}

describe("세팅 내보내기", () => {
  it("장비표에 무기·방어구·장식주·호석·스킬 이름이 풀려 나온다", () => {
    const sheet = describeBuild(sample(), ix, profile);
    expect(sheet.weapon?.name).toBe(weapon.name.ko);
    expect(sheet.weapon?.slots[0]).toContain(wdeco.name.ko);
    expect(sheet.armor).toHaveLength(1);
    expect(sheet.armor[0].part).toBe("머리");
    expect(sheet.armor[0].slots[0]).toContain(adeco.name.ko);
    expect(sheet.armor[0].slots[1]).toContain("(빈 슬롯)");
    expect(sheet.emptySlots.some((s) => s.startsWith("머리 "))).toBe(true);
    expect(sheet.talisman).toEqual({ kind: "제작", name: charm.name.ko });
    const skill = ix.skill.get(adeco.skills[0].skillId)!.name.ko;
    expect(sheet.skills.some((s) => s.startsWith(skill))).toBe(true);

    const text = sheetToText("테스트", sheet);
    expect(text).toContain(`무기: ${weapon.name.ko}`);
    expect(text).toContain(`머리: ${head.name.ko}`);
    expect(text).toContain(`호석: ${charm.name.ko}`);
  });

  it("감정 호석은 스킬·슬롯·장식주까지 적는다", () => {
    const skill = data.skills.find((s) => s.kind === "weapon")!;
    const b: Build = {
      ...emptyBuild(),
      talisman: { kind: "owned", talisman: { rarity: 8, favorite: false, skills: [{ skillId: skill.id, level: 2 }], slots: [{ kind: "weapon", size: 1 }] }, decorations: [null] },
    };
    const t = describeBuild(b, ix, profile).talisman;
    expect(t).toMatchObject({ kind: "감정", rarity: 8, skills: [`${skill.name.ko} Lv2`], slots: ["무기① (빈 슬롯)"] });
  });

  it("파일로 썼다가 다시 읽으면 같은 장비", () => {
    const b = sample();
    const text = buildsToFile("나", [{ name: "화속", favorite: true, sheet: describeBuild(b, ix, profile), build: b }]);
    const back = buildsFromFile(text);
    expect(back.hunter).toBe("나");
    expect(back.builds).toEqual([{ name: "화속", favorite: true, current: false, build: b }]);
    expect(() => buildsFromFile("{}")).toThrow("세팅 파일이 아니에요");
    expect(() => buildsFromFile("abc")).toThrow("JSON");
  });

  it("불러올 때 같은 장비는 건너뛰고, 즐겨찾기는 살린다", () => {
    const b = sample();
    const list = addSaved([], profile.id, b, "원래", ix).list;
    const other = { ...sample(), weaponDecorations: [] };
    const res = mergeImported(list, profile.id, [
      { name: "원래", favorite: false, current: false, build: b },
      { name: "원래", favorite: true, current: false, build: other },
      { name: "", favorite: false, current: true, build: emptyBuild() },
    ], ix);
    expect(res.added).toBe(2);
    expect(res.skipped).toBe(1);
    expect(res.list.map((s) => [s.name, s.favorite])).toEqual([["원래", false], ["원래 2", true], ["가져온 세팅", false]]);
  });

  it("파일 이름은 영문과 저장 시각", () => {
    expect(exportFileName(new Date(2026, 11, 16, 23, 2, 9))).toBe("wilds-sim-builds-20261216-230209.json");
  });
});
