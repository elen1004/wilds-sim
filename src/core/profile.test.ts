import { describe, expect, it } from "vitest";
import { initialStore, newProfile, repairStore, uniqueName, upsertProfile } from "./profile.ts";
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
