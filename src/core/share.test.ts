import { describe, expect, it } from "vitest";
import type { OwnedTalisman } from "../data/talismans.ts";
import type { Profile } from "./profile.ts";
import { newArtian, newProfile } from "./profile.ts";
import { bytesToProfile, decodeShare, encodeShare, profileFromFile, profileToBytes, profileToFile, shareCodeFromHash, shareUrl } from "./share.ts";

function sample(): Profile {
  const p = newProfile("  친구   A  ");
  p.talismans = [
    { rarity: 8, favorite: true, box: 1308, skills: [{ skillId: 12, level: 2 }, { skillId: 150, level: 1 }], slots: [{ kind: "weapon", size: 1 }, { kind: "armor", size: 1 }] },
    { rarity: 6, favorite: false, box: 3, skills: [{ skillId: 7, level: 3 }], slots: [] },
    { rarity: 7, favorite: false, skills: [{ skillId: 300, level: 1 }], slots: [{ kind: "armor", size: 2 }] }, // 직접 입력 (상자 번호 없음)
  ];
  p.transcended = [512, 40, 512, 41];
  const a = newArtian(1182);
  Object.assign(a, { memo: "불 속성형", attack: 226, affinity: -15, element: { type: "fire", value: 450 }, setSkill: 160, groupSkill: 170 });
  const b = newArtian(90003);
  p.artian = [a, b];
  return p;
}

/** 실제 호석 상자처럼 무작위 호석을 만든다 (같은 시드면 같은 결과) */
function randomTalismans(count: number, seed = 1): OwnedTalisman[] {
  let x = seed;
  const rnd = (n: number) => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x % n;
  };
  return Array.from({ length: count }, (_, i) => ({
    rarity: 5 + rnd(4),
    favorite: rnd(10) === 0,
    box: i * 2 + rnd(2),
    skills: Array.from({ length: 1 + rnd(3) }, () => ({ skillId: 1 + rnd(179), level: 1 + rnd(3) })),
    slots: Array.from({ length: rnd(4) }, () => ({ kind: rnd(5) === 0 ? ("weapon" as const) : ("armor" as const), size: 1 + rnd(3) })),
  }));
}

const comparable = (p: Profile) => ({
  name: p.name,
  talismans: [...p.talismans].sort((a, b) => (a.box ?? Infinity) - (b.box ?? Infinity)),
  transcended: [...new Set(p.transcended)].sort((a, b) => a - b),
  artian: p.artian.map(({ uid: _uid, ...rest }) => rest),
});

describe("프로필 공유", () => {
  it("이진 형식으로 바꿨다 되돌리면 내용이 같다", () => {
    const p = sample();
    const back = bytesToProfile(profileToBytes(p));
    expect(comparable(back)).toEqual(comparable(p));
    expect(back.name).toBe("친구 A");
    expect(back.id).not.toBe(p.id);
    expect(back.receivedAt).toBeTruthy();
  });

  it("링크 코드로 바꿨다 되돌리면 내용이 같다", async () => {
    const p = sample();
    const code = await encodeShare(p);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(comparable(await decodeShare(code))).toEqual(comparable(p));
  });

  it("호석 960개도 링크 길이가 적당하다", async () => {
    const p = newProfile("나", randomTalismans(960));
    const code = await encodeShare(p);
    // 무작위라 실제 호석보다 압축이 덜 된다. 메신저에 붙여 넣기 무리 없는 수준인지 본다.
    expect(code.length).toBeLessThan(12000);
    expect(comparable(await decodeShare(code))).toEqual(comparable(p));
  });

  it("잘린 링크는 알기 쉬운 오류를 낸다", async () => {
    const code = await encodeShare(newProfile("나", randomTalismans(50)));
    await expect(decodeShare(code.slice(0, code.length / 2))).rejects.toThrow(/잘렸|끊겼/);
    await expect(decodeShare("abc")).rejects.toThrow();
  });

  it("주소에서 공유 코드를 꺼낸다", () => {
    expect(shareCodeFromHash("#share=AbC-_")).toBe("AbC-_");
    expect(shareCodeFromHash("#other")).toBeNull();
    expect(shareUrl("https://x.github.io/wildssim/#old", "AbC")).toBe("https://x.github.io/wildssim/#share=AbC");
  });

  it("프로필 파일로 바꿨다 되돌리면 내용이 같다", () => {
    const p = sample();
    expect(comparable(profileFromFile(profileToFile(p)))).toEqual(comparable(p));
    expect(() => profileFromFile("{}")).toThrow(/프로필 파일이 아니에요/);
    expect(() => profileFromFile("not json")).toThrow(/JSON/);
  });
});
