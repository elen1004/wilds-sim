import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GameData } from "../data/schema.ts";
import { makeIndex } from "./build.ts";
import { initialStore, newProfile, profileProblems, repairStore, uniqueName, upsertProfile } from "./profile.ts";
import type { ProfileStore } from "./profile.ts";

describe("프로필 저장소", () => {
  it("첫 실행 때 예전 호석 목록으로 '나' 프로필을 만든다", () => {
    const s = initialStore([{ rarity: 8, favorite: false, skills: [{ skillId: 1, level: 1 }], slots: [] }]);
    expect(s.profiles).toHaveLength(1);
    expect(s.profiles[0].name).toBe("나");
    expect(s.profiles[0].talismans).toHaveLength(1);
    expect(s.activeId).toBe(s.profiles[0].id);
  });

  it("받은 프로필을 새로 추가하면 이름이 겹치지 않게 번호를 붙이고 활성화한다", () => {
    const s = initialStore(null);
    const incoming = newProfile("나");
    const next = upsertProfile(s, incoming, null);
    expect(next.profiles.map((p) => p.name)).toEqual(["나", "나 2"]);
    expect(next.activeId).toBe(incoming.id);
    expect(uniqueName("나", next.profiles)).toBe("나 3");
  });

  it("바꾸기를 고르면 원래 프로필 id 를 유지한 채 내용만 바꾼다", () => {
    const s = initialStore(null);
    const target = s.profiles[0].id;
    const incoming = newProfile("나", [{ rarity: 7, favorite: false, skills: [], slots: [] }]);
    const next = upsertProfile(s, incoming, target);
    expect(next.profiles).toHaveLength(1);
    expect(next.profiles[0].id).toBe(target);
    expect(next.profiles[0].talismans).toHaveLength(1);
  });

  it("깨진 저장 값을 고친다", () => {
    const broken = { version: 1, activeId: "없는 id", profiles: [{ id: "a", name: "친구" }] } as unknown as ProfileStore;
    const fixed = repairStore(broken);
    expect(fixed.activeId).toBe("a");
    expect(fixed.profiles[0].talismans).toEqual([]);
    expect(repairStore({ version: 1, activeId: "", profiles: [] }).profiles).toHaveLength(1);
  });

  it("이름 앞뒤 공백을 정리하고 길이를 제한한다", () => {
    expect(newProfile("  친구   B ").name).toBe("친구 B");
    expect(newProfile("   ").name).toBe("이름 없음");
    expect(newProfile("가".repeat(50)).name).toHaveLength(30);
  });
});

describe("받은 프로필 검사", () => {
  const data = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "public", "data", "wilds-data.json"), "utf8")) as GameData;
  const ix = makeIndex(data);
  const sid = (ko: string) => data.skills.find((s) => s.name.ko === ko)!.id;

  it("최대 레벨을 넘는 스킬, 이상한 레어도·슬롯, 같은 스킬 두 번을 잡는다", () => {
    const p = newProfile("친구", [
      { rarity: 7, favorite: false, skills: [{ skillId: sid("공격"), level: 9 }], slots: [] },
      { rarity: 9, favorite: false, skills: [], slots: [{ kind: "armor", size: 4 }] },
      { rarity: 8, favorite: false, skills: [{ skillId: sid("간파"), level: 1 }, { skillId: sid("간파"), level: 1 }], slots: [] },
    ]);
    const problems = profileProblems(p, ix);
    expect(problems[0]).toContain("공격 최대 Lv5");
    expect(problems[1]).toContain("레어도 9");
    expect(problems[1]).toContain("슬롯 크기는 1~3");
    expect(problems[2]).toContain("같은 스킬이 두 번");
  });

  it("레벨은 맞지만 생성표에 없는 호석은 개수로 알려준다", () => {
    // 무기 슬롯은 R8 에서만 나옴
    const p = newProfile("친구", [{ rarity: 5, favorite: false, skills: [{ skillId: sid("공격"), level: 1 }], slots: [{ kind: "weapon", size: 1 }] }]);
    expect(profileProblems(p, ix)).toEqual([expect.stringContaining("생성표에 없는 조합(또는 레어도)의 호석 1개")]);
  });
});
