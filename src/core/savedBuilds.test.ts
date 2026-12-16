import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GameData } from "../data/schema.ts";
import { emptyBuild, makeIndex } from "./build.ts";
import type { Build } from "./build.ts";
import {
  addSaved, overwriteSaved, removeSaved, renameSaved, repairSaved, sameBuild, savedForProfile, toggleFavorite,
} from "./savedBuilds.ts";
import type { SavedBuild } from "./savedBuilds.ts";

const data = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8")) as GameData;
const ix = makeIndex(data);
const weapon = data.weapons[0];

function withWeapon(): Build {
  return { ...emptyBuild(), weaponId: weapon.id };
}

describe("저장한 세팅", () => {
  it("이름을 비우면 무기 이름으로 짓고, 겹치면 번호를 붙인다", () => {
    let list: SavedBuild[] = [];
    list = addSaved(list, "p1", withWeapon(), "  ", ix).list;
    list = addSaved(list, "p1", withWeapon(), "", ix).list;
    list = addSaved(list, "p2", withWeapon(), "", ix).list;
    expect(list.map((s) => s.name)).toEqual([`${weapon.name.ko} 세팅`, `${weapon.name.ko} 세팅 2`, `${weapon.name.ko} 세팅`]);
    expect(addSaved([], "p1", emptyBuild(), "", ix).saved.name).toBe("내 세팅");
    expect(addSaved([], "p1", emptyBuild(), "  화속   태도 ", ix).saved.name).toBe("화속 태도");
  });

  it("저장한 뒤 빌드를 바꿔도 저장본은 그대로", () => {
    const b = withWeapon();
    const { list, saved } = addSaved([], "p1", b, "a", ix);
    b.weaponDecorations.push(1);
    expect(list[0].build.weaponDecorations).toEqual([]);
    expect(saved.favorite).toBe(false);
  });

  it("즐겨찾기 먼저, 그다음 최근 순. 다른 헌터 세팅은 빠진다", () => {
    const at = (id: string, profileId: string, savedAt: string, favorite = false): SavedBuild =>
      ({ id, profileId, name: id, favorite, build: emptyBuild(), savedAt });
    let list = [at("old", "p1", "2026-01-01"), at("new", "p1", "2026-03-01"), at("fav", "p1", "2025-01-01"), at("other", "p2", "2026-05-01")];
    list = toggleFavorite(list, "fav");
    expect(savedForProfile(list, "p1").map((s) => s.id)).toEqual(["fav", "new", "old"]);
    expect(savedForProfile(list, "p1", true).map((s) => s.id)).toEqual(["fav"]);
    list = overwriteSaved(list, "old", withWeapon());
    expect(savedForProfile(list, "p1").map((s) => s.id)).toEqual(["fav", "old", "new"]);
    expect(list.find((s) => s.id === "old")!.build.weaponId).toBe(weapon.id);
    expect(removeSaved(list, "old").map((s) => s.id)).toEqual(["new", "fav", "other"]);
  });

  it("이름 바꾸기: 빈 이름은 무시, 같은 헌터 안에서 겹치면 번호", () => {
    let list = addSaved([], "p1", emptyBuild(), "A", ix).list;
    list = addSaved(list, "p1", emptyBuild(), "B", ix).list;
    const b = list[1].id;
    expect(renameSaved(list, b, "   ")).toBe(list);
    expect(renameSaved(list, b, "A").find((s) => s.id === b)!.name).toBe("A 2");
  });

  it("같은 장비인지 비교 (끝의 빈 슬롯·부위 순서는 무시)", () => {
    const a: Build = { ...withWeapon(), weaponDecorations: [5, null], armor: { head: { pieceId: 1, transcended: false, decorations: [null] }, legs: { pieceId: 2, transcended: true, decorations: [] } } };
    const b: Build = { ...withWeapon(), weaponDecorations: [5], armor: { legs: { pieceId: 2, transcended: false, decorations: [] }, head: { pieceId: 1, transcended: false, decorations: [] } } };
    expect(sameBuild(a, b)).toBe(true);
    expect(sameBuild(a, { ...b, weaponDecorations: [6] })).toBe(false);
    expect(sameBuild(a, { ...b, talisman: { kind: "crafted", charmId: 1 } })).toBe(false);
  });

  it("깨진 저장값은 쓸 수 있는 것만 남긴다", () => {
    expect(repairSaved(null)).toEqual([]);
    const ok = { id: "x", profileId: "p", name: "n", build: emptyBuild(), savedAt: "2026-01-01" };
    expect(repairSaved([ok, { id: 1 }, null, { ...ok, id: "y", build: null }])).toEqual([{ ...ok, favorite: false }]);
  });
});
