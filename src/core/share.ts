// 프로필을 링크(#share=...) 와 파일로 주고받는다.
//
// 링크는 호석 900개 이상도 담아야 해서 JSON 대신 작은 이진 형식을 쓰고 deflate 로 압축한다.
// 링크의 # 뒤 부분은 서버로 전송되지 않으므로 호스팅 서버에도 남지 않는다.
//
// 이진 형식 v1 (정수는 LEB128 varint, 부호 있는 값은 zigzag)
//   'W' 1                                  머리 (2바이트)
//   이름                                    varint 길이 + UTF-8
//   호석 수, 호석마다 (상자 번호 순):
//     flags     하위 4비트 레어도, 0x10 즐겨찾기, 0x20 상자 번호 있음
//     [상자]    varint (바로 앞 호석 상자 번호와의 차이)
//     counts    상위 4비트 스킬 수, 하위 4비트 슬롯 수
//     스킬      varint 스킬 id + 1바이트 레벨
//     슬롯      1바이트: 0x10 무기 슬롯 + 크기
//   한계돌파 방어구 수, id (오름차순, 앞 값과의 차이)
//   아티아 무기 수, 무기마다:
//     flags     0x01 공격 0x02 회심 0x04 속성 0x08 시리즈 0x10 그룹 0x20 메모
//     varint 무기 id, 이후 flags 에 켜진 값만 순서대로

import type { OwnedTalisman } from "../data/talismans.ts";
import type { ElementType, OwnedArtian, Profile } from "./profile.ts";
import { ELEMENT_TYPES, cleanName, newId } from "./profile.ts";

export const SHARE_PREFIX = "#share=";
const MAGIC = 0x57; // 'W'
const VERSION = 1;

// ---------------- 바이트 쓰기/읽기 ----------------

class Writer {
  private bytes: number[] = [];
  byte(n: number) {
    this.bytes.push(n & 0xff);
  }
  uint(n: number) {
    if (!Number.isInteger(n) || n < 0) throw new Error(`음수가 아닌 정수가 아님: ${n}`);
    do {
      let b = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) b |= 0x80;
      this.bytes.push(b);
    } while (n > 0);
  }
  int(n: number) {
    this.uint(n >= 0 ? n * 2 : -n * 2 - 1);
  }
  text(s: string) {
    const b = new TextEncoder().encode(s);
    this.uint(b.length);
    this.bytes.push(...b);
  }
  done() {
    return Uint8Array.from(this.bytes);
  }
}

class Reader {
  private pos = 0;
  private bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  byte() {
    if (this.pos >= this.bytes.length) throw new Error("데이터가 중간에 끊겼어요");
    return this.bytes[this.pos++];
  }
  uint() {
    let n = 0;
    let mul = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.byte();
      n += (b & 0x7f) * mul;
      if (!(b & 0x80)) return n;
      mul *= 128;
    }
    throw new Error("숫자가 너무 커요");
  }
  int() {
    const z = this.uint();
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2;
  }
  text() {
    const len = this.uint();
    if (this.pos + len > this.bytes.length) throw new Error("데이터가 중간에 끊겼어요");
    const s = new TextDecoder().decode(this.bytes.subarray(this.pos, this.pos + len));
    this.pos += len;
    return s;
  }
  get finished() {
    return this.pos === this.bytes.length;
  }
}

// ---------------- 프로필 ↔ 바이트 ----------------

export function profileToBytes(p: Profile): Uint8Array {
  const w = new Writer();
  w.byte(MAGIC);
  w.byte(VERSION);
  w.text(p.name);

  // 상자 번호 순으로 정렬해야 차이값이 작아진다. 상자 번호 없는 호석(직접 입력)은 뒤로.
  const talismans = [...p.talismans].sort((a, b) => (a.box ?? Infinity) - (b.box ?? Infinity));
  w.uint(talismans.length);
  let prevBox = -1;
  for (const t of talismans) {
    const hasBox = t.box !== undefined;
    if (t.rarity < 1 || t.rarity > 15) throw new Error(`레어도 ${t.rarity}`);
    if (t.skills.length > 15 || t.slots.length > 15) throw new Error("스킬·슬롯이 너무 많은 호석");
    w.byte(t.rarity | (t.favorite ? 0x10 : 0) | (hasBox ? 0x20 : 0));
    if (hasBox) {
      w.uint(t.box! - prevBox - 1);
      prevBox = t.box!;
    }
    w.byte((t.skills.length << 4) | t.slots.length);
    for (const s of t.skills) {
      w.uint(s.skillId);
      w.byte(s.level);
    }
    for (const s of t.slots) w.byte((s.kind === "weapon" ? 0x10 : 0) | s.size);
  }

  const transcended = [...new Set(p.transcended)].sort((a, b) => a - b);
  w.uint(transcended.length);
  let prev = 0;
  for (const id of transcended) {
    w.uint(id - prev);
    prev = id;
  }

  w.uint(p.artian.length);
  for (const a of p.artian) {
    const flags =
      (a.attack !== null ? 0x01 : 0) | (a.affinity !== null ? 0x02 : 0) | (a.element ? 0x04 : 0) |
      (a.setSkill !== null ? 0x08 : 0) | (a.groupSkill !== null ? 0x10 : 0) | (a.memo ? 0x20 : 0);
    w.byte(flags);
    w.uint(a.weaponId);
    if (a.attack !== null) w.uint(a.attack);
    if (a.affinity !== null) w.int(a.affinity);
    if (a.element) {
      w.byte(ELEMENT_TYPES.indexOf(a.element.type));
      w.uint(a.element.value);
    }
    if (a.setSkill !== null) w.uint(a.setSkill);
    if (a.groupSkill !== null) w.uint(a.groupSkill);
    if (a.memo) w.text(a.memo);
  }
  return w.done();
}

export function bytesToProfile(bytes: Uint8Array): Profile {
  const r = new Reader(bytes);
  if (r.byte() !== MAGIC) throw new Error("WildsSim 프로필 데이터가 아니에요");
  const version = r.byte();
  if (version !== VERSION) throw new Error(`이 앱보다 새 형식(v${version})이에요. 페이지를 새로 고쳐 보세요.`);
  const name = cleanName(r.text());

  const talismans: OwnedTalisman[] = [];
  let prevBox = -1;
  for (let n = r.uint(); n > 0; n--) {
    const flags = r.byte();
    const t: OwnedTalisman = { rarity: flags & 0x0f, favorite: !!(flags & 0x10), skills: [], slots: [] };
    if (flags & 0x20) {
      t.box = prevBox + 1 + r.uint();
      prevBox = t.box;
    }
    const counts = r.byte();
    for (let i = 0; i < counts >> 4; i++) t.skills.push({ skillId: r.uint(), level: r.byte() });
    for (let i = 0; i < (counts & 0x0f); i++) {
      const b = r.byte();
      t.slots.push({ kind: b & 0x10 ? "weapon" : "armor", size: b & 0x0f });
    }
    talismans.push(t);
  }

  const transcended: number[] = [];
  let prev = 0;
  for (let n = r.uint(); n > 0; n--) {
    prev += r.uint();
    transcended.push(prev);
  }

  const artian: OwnedArtian[] = [];
  for (let n = r.uint(); n > 0; n--) {
    const flags = r.byte();
    const a: OwnedArtian = { uid: newId(), weaponId: r.uint(), memo: "", attack: null, affinity: null, element: null, setSkill: null, groupSkill: null };
    if (flags & 0x01) a.attack = r.uint();
    if (flags & 0x02) a.affinity = r.int();
    if (flags & 0x04) {
      const type: ElementType | undefined = ELEMENT_TYPES[r.byte()];
      const value = r.uint();
      if (type) a.element = { type, value };
    }
    if (flags & 0x08) a.setSkill = r.uint();
    if (flags & 0x10) a.groupSkill = r.uint();
    if (flags & 0x20) a.memo = r.text();
    artian.push(a);
  }
  if (!r.finished) throw new Error("데이터 끝에 알 수 없는 값이 있어요");

  const now = new Date().toISOString();
  return { id: newId(), name, talismans, artian, transcended, updatedAt: now, receivedAt: now };
}

// ---------------- 압축 + base64url ----------------

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** 프로필 → 링크의 # 뒤에 붙일 문자열 (SHARE_PREFIX 제외) */
export async function encodeShare(p: Profile): Promise<string> {
  return toBase64Url(await pipe(profileToBytes(p), new CompressionStream("deflate-raw")));
}

export async function decodeShare(code: string): Promise<Profile> {
  let bytes: Uint8Array;
  try {
    bytes = await pipe(fromBase64Url(code.trim()), new DecompressionStream("deflate-raw"));
  } catch {
    throw new Error("링크가 잘렸거나 잘못됐어요. 링크 전체를 복사했는지 확인해 주세요.");
  }
  return bytesToProfile(bytes);
}

/** 주소의 # 부분에서 공유 코드를 꺼낸다. 없으면 null */
export function shareCodeFromHash(hash: string): string | null {
  return hash.startsWith(SHARE_PREFIX) ? decodeURIComponent(hash.slice(SHARE_PREFIX.length)) : null;
}

export function shareUrl(base: string, code: string): string {
  return `${base.split("#")[0]}${SHARE_PREFIX}${code}`;
}

// ---------------- JSON 파일 ----------------

export type ProfileFileV1 = { format: "wilds-sim-profile"; version: 1; exportedAt: string; profile: Omit<Profile, "id"> };

export function profileToFile(p: Profile): string {
  const { id: _id, ...rest } = p;
  const file: ProfileFileV1 = { format: "wilds-sim-profile", version: 1, exportedAt: new Date().toISOString(), profile: rest };
  return JSON.stringify(file);
}

/** 프로필 파일을 읽는다. 내용은 이진 형식을 한 번 거쳐서 같은 검사를 받게 한다 */
export function profileFromFile(text: string): Profile {
  let raw: Partial<ProfileFileV1>;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("JSON 파일이 아니에요");
  }
  if (raw.format !== "wilds-sim-profile" || raw.version !== 1 || !raw.profile) {
    throw new Error("WildsSim 프로필 파일이 아니에요 (format: wilds-sim-profile, version 1)");
  }
  const p = raw.profile;
  return bytesToProfile(
    profileToBytes({
      id: "",
      name: String(p.name ?? ""),
      talismans: p.talismans ?? [],
      artian: p.artian ?? [],
      transcended: p.transcended ?? [],
      updatedAt: "",
    }),
  );
}
