import { describe, expect, it } from "vitest";
import { emptyBuild } from "./build.ts";
import type { Build } from "./build.ts";
import type { Profile } from "./profile.ts";
import type { SavedBuild } from "./savedBuilds.ts";
import { fromSyncFile, mergeSync, sameSyncData, toSyncFile } from "./sync.ts";
import type { SyncData } from "./sync.ts";

const T = (m: number) => new Date(Date.UTC(2026, 11, 18, 0, m)).toISOString();
const talisman = { rarity: 7, skills: [{ skillId: 1, level: 2 }], slots: [], favorite: false };

function profile(id: string, name: string, at: number, talismans = 0): Profile {
  return { id, name, talismans: Array.from({ length: talismans }, () => talisman), artian: [], transcended: [], updatedAt: T(at) };
}
function build(weaponId: number): Build {
  return { ...emptyBuild(), weaponId };
}
function saved(id: string, profileId: string, name: string, at: number, weaponId = 1): SavedBuild {
  return { id, profileId, name, favorite: false, build: build(weaponId), savedAt: T(at) };
}
const data = (profiles: Profile[], s: SavedBuild[] = [], deleted: Record<string, string> = {}): SyncData => ({ profiles, saved: s, deleted });

describe("컴퓨터 사이 동기화 합치기", () => {
  it("파일이 없으면 이 컴퓨터 값 그대로", () => {
    const local = data([profile("a", "나", 1, 3)]);
    expect(mergeSync(local, null)).toBe(local);
  });

  it("같은 id 는 최근에 바꾼 쪽, 서로 다른 것은 둘 다 남긴다", () => {
    const local = data([profile("a", "나", 5, 4)], [saved("s1", "a", "태도", 1), saved("s2", "a", "대검", 2)]);
    const remote = data([profile("a", "나", 3, 2)], [{ ...saved("s1", "a", "태도 새이름", 1), touchedAt: T(9) }, saved("s3", "a", "랜스", 4)]);
    const m = mergeSync(local, remote);
    expect(m.profiles).toHaveLength(1);
    expect(m.profiles[0].talismans).toHaveLength(4);
    expect(m.saved.map((s) => s.name).sort()).toEqual(["랜스", "대검", "태도 새이름"].sort());
  });

  it("지운 세팅은 다른 컴퓨터에서 다시 살아나지 않는다 (지운 뒤에 고친 것은 남김)", () => {
    const local = data([profile("a", "나", 1)], [saved("s2", "a", "남김", 1)], { s1: T(5), s2: T(3) });
    const remote = data([profile("a", "나", 1)], [saved("s1", "a", "지움", 1), { ...saved("s2", "a", "남김", 1), touchedAt: T(4) }]);
    const m = mergeSync(local, remote);
    expect(m.saved.map((s) => s.id)).toEqual(["s2"]);
    expect(m.deleted).toEqual({ s1: T(5), s2: T(3) });
    // 반대 방향(지운 기록이 파일에 있을 때)도 같다
    const back = mergeSync(remote, m);
    expect(back.saved.map((s) => s.id)).toEqual(["s2"]);
  });

  it("처음 연결: 새 컴퓨터의 빈 '나'는 버리고 파일의 '나'를 쓴다", () => {
    const local = data([profile("new", "나", 50)]);
    const remote = data([profile("old", "나", 1, 30)], [saved("s1", "old", "태도", 1)]);
    const m = mergeSync(local, remote, { firstLink: true });
    expect(m.profiles.map((p) => p.id)).toEqual(["old"]);
    expect(m.profiles[0].talismans).toHaveLength(30);
    expect(m.saved).toHaveLength(1);
  });

  it("처음 연결: 파일로 옮겨 둔 같은 이름 프로필은 하나로 합치고 같은 세팅은 겹치지 않게", () => {
    const local = data([profile("new", "나", 50, 31)], [saved("x1", "new", "태도", 40, 7), saved("x2", "new", "새 세팅", 41, 8)]);
    const remote = data([profile("old", "나", 1, 30), profile("f", "친구", 1, 5)], [saved("s1", "old", "태도", 1, 7)]);
    const m = mergeSync(local, remote, { firstLink: true });
    expect(m.profiles.map((p) => p.id).sort()).toEqual(["f", "old"]);
    expect(m.profiles.find((p) => p.id === "old")!.talismans).toHaveLength(31); // 더 최근 호석
    expect(m.saved.map((s) => [s.id, s.profileId]).sort()).toEqual([["s1", "old"], ["x2", "old"]]);
  });

  it("처음 연결이 아니면 이름이 같아도 따로 둔다", () => {
    const m = mergeSync(data([profile("b", "나", 5, 1)]), data([profile("a", "나", 1, 1)]));
    expect(m.profiles).toHaveLength(2);
  });

  it("파일로 쓰고 읽으면 같은 값", () => {
    const d = data([profile("a", "나", 1, 2)], [saved("s1", "a", "태도", 1)], { z: T(1) });
    expect(sameSyncData(fromSyncFile(toSyncFile(d)), d)).toBe(true);
    expect(() => fromSyncFile('{"format":"other"}')).toThrow();
  });
});
