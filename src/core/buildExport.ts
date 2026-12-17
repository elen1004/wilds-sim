// 세팅 내보내기: 저장한 세팅(과 지금 빌더 장비)을 사람이 읽기 쉬운 파일·글로 만든다.
//
// 파일 하나에 두 가지를 같이 담는다.
//   - sheet: 게임에서 그대로 따라 끼울 수 있게 이름으로 풀어 쓴 장비표 (무기·방어구·호석·장식주·스킬·대미지)
//   - build: 앱으로 다시 불러올 때 쓰는 원래 값 (id)
// 파일 이름에 시각을 넣어 쌓아 두면 기록으로 남고, 가장 최근 파일이 "지금 세팅"이 된다.

import type { Build, BuildSummary, DecoList, GameIndex } from "./build.ts";
import { PART_LABEL, armorSlots, summarize } from "./build.ts";
import type { DamageResult } from "./damage.ts";
import { SHARP_KO } from "./damage.ts";
import type { OwnedArtian, Profile } from "./profile.ts";
import type { SavedBuild } from "./savedBuilds.ts";
import { addSaved, sameBuild } from "./savedBuilds.ts";
import { ARMOR_PARTS, WEAPON_KIND_KO } from "../data/schema.ts";
import type { ArmorPart } from "../data/schema.ts";

export const EXPORT_FORMAT = "wilds-sim-builds";
export const EXPORT_VERSION = 1;

const ELEMENT_KO: Record<string, string> = {
  fire: "불", water: "물", ice: "얼음", thunder: "번개", dragon: "용",
  poison: "독", paralysis: "마비", sleep: "수면", blastblight: "폭파",
};
const CIRCLED = ["", "①", "②", "③"];
const mark = (size: number) => CIRCLED[size] ?? String(size);

/** 슬롯 하나: "③ 공격주【3】" 또는 "② (빈 슬롯)" */
export type SlotLine = string;

export type BuildSheet = {
  weapon: null | {
    name: string;
    kind: string;
    /** 아티아 무기면 게임 화면 값 */
    artian?: { memo?: string; attack: number | null; affinity: number | null; element: string | null; setSkill: string | null; groupSkill: string | null };
    slots: SlotLine[];
  };
  armor: { part: string; name: string; transcended: boolean; slots: SlotLine[] }[];
  talisman:
    | null
    | { kind: "제작"; name: string }
    | { kind: "감정"; rarity: number; skills: string[]; slots: SlotLine[]; box?: number };
  /** 발동 스킬 "공격 Lv5/5" (레벨 높은 순) */
  skills: string[];
  /** 시리즈·그룹 스킬 "○○ 2부위 → Lv1" */
  bonuses: string[];
  /** 장식주를 안 넣은 슬롯 "몸통 ②" */
  emptySlots: string[];
  defense: { base: number; max: number };
  damage: null | { hit: number; efr: number; efe: number; attack: number; affinity: number; element: number; sharpness: string | null };
  problems: string[];
};

export type ExportedBuild = {
  name: string;
  favorite: boolean;
  /** "지금 빌더 장비"면 true (저장하지 않은 상태 그대로) */
  current?: boolean;
  savedAt?: string;
  updatedAt?: string;
  sheet: BuildSheet;
  build: Build;
};

export type BuildsFileV1 = {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  hunter: string;
  builds: ExportedBuild[];
};

function decoName(ix: GameIndex, id: number | null): string | null {
  if (id === null) return null;
  return ix.decoration.get(id)?.name.ko ?? `장식주 #${id}`;
}

function slotLines(ix: GameIndex, sizes: { size: number; prefix?: string }[], decos: DecoList): SlotLine[] {
  return sizes.map((s, i) => `${s.prefix ?? ""}${mark(s.size)} ${decoName(ix, decos[i] ?? null) ?? "(빈 슬롯)"}`);
}

/** 빌드 하나를 장비표로. build 는 applyProfile 을 거친 값(아티아·한계돌파 반영)을 넘긴다 */
export function describeBuild(
  build: Build,
  ix: GameIndex,
  profile: Profile,
  damage: DamageResult | null = null,
  summary: BuildSummary = summarize(build, ix),
): BuildSheet {
  const skillName = (id: number | null) => (id === null ? null : (ix.skill.get(id)?.name.ko ?? `스킬 #${id}`));

  let weapon: BuildSheet["weapon"] = null;
  if (build.weaponId !== null) {
    const w = ix.weapon.get(build.weaponId);
    const a: OwnedArtian | undefined = build.artianUid ? profile.artian.find((x) => x.uid === build.artianUid) : undefined;
    weapon = {
      name: w ? (w.gogmaArtian ? `${w.name.ko} (고마 아티아)` : w.name.ko) : `무기 #${build.weaponId}`,
      kind: w ? WEAPON_KIND_KO[w.kind] : "?",
      slots: w ? slotLines(ix, w.slots.map((size) => ({ size })), build.weaponDecorations) : [],
    };
    if (a) {
      weapon.artian = {
        ...(a.memo ? { memo: a.memo } : {}),
        attack: a.attack,
        affinity: a.affinity,
        element: a.element ? `${ELEMENT_KO[a.element.type] ?? a.element.type} ${a.element.value}` : null,
        setSkill: skillName(a.setSkill),
        groupSkill: skillName(a.groupSkill),
      };
    }
  }

  const armor: BuildSheet["armor"] = [];
  for (const part of ARMOR_PARTS) {
    const eq = build.armor[part as ArmorPart];
    if (!eq) continue;
    const piece = ix.armor.get(eq.pieceId);
    armor.push({
      part: PART_LABEL[part],
      name: piece?.name.ko ?? `방어구 #${eq.pieceId}`,
      transcended: eq.transcended,
      slots: piece ? slotLines(ix, armorSlots(piece, eq.transcended).map((size) => ({ size })), eq.decorations) : [],
    });
  }

  let talisman: BuildSheet["talisman"] = null;
  const t = build.talisman;
  if (t?.kind === "crafted") {
    talisman = { kind: "제작", name: ix.charm.get(t.charmId)?.name.ko ?? `호석 #${t.charmId}` };
  } else if (t?.kind === "owned") {
    talisman = {
      kind: "감정",
      rarity: t.talisman.rarity,
      skills: t.talisman.skills.map((s) => `${skillName(s.skillId)} Lv${s.level}`),
      slots: slotLines(ix, t.talisman.slots.map((s) => ({ size: s.size, prefix: s.kind === "weapon" ? "무기" : "방어구" })), t.decorations),
      ...(t.talisman.box !== undefined ? { box: t.talisman.box } : {}),
    };
  }

  return {
    weapon,
    armor,
    talisman,
    skills: summary.skills.map((s) => `${skillName(s.skillId)} Lv${s.level}/${s.maxLevel}${s.points > s.maxLevel ? ` (+${s.points - s.maxLevel} 넘침)` : ""}`),
    bonuses: summary.bonuses.map((b) => `${skillName(b.skillId)} ${b.pieces}부위 → ${b.level ? `Lv${b.level}` : "미발동"}${b.nextAt ? ` (다음 ${b.nextAt}부위)` : ""}`),
    emptySlots: summary.slots
      .filter((s) => s.decorationId === null)
      .map((s) => `${s.owner} ${s.owner === "호석" ? (s.kind === "weapon" ? "무기" : "방어구") : ""}${mark(s.size)}`),
    defense: summary.defense,
    damage: damage && {
      hit: round(damage.hit),
      efr: round(damage.efr),
      efe: round(damage.efe),
      attack: round(damage.attack),
      affinity: round(damage.affinity),
      element: round(damage.element),
      sharpness: damage.sharpness ? SHARP_KO[damage.sharpness] : null,
    },
    problems: summary.problems,
  };
}

const round = (x: number) => Math.round(x * 10) / 10;

export function buildsToFile(hunter: string, builds: ExportedBuild[], now = new Date()): string {
  const file: BuildsFileV1 = { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), hunter, builds };
  return JSON.stringify(file, null, 2) + "\n";
}

/**
 * 파일 이름: wilds-sim-builds-20261216-230209.json
 * 일부 브라우저가 한글 파일 이름을 "download" 로 바꿔 버려서 영문·숫자만 쓴다 (헌터 이름은 파일 안에 있다).
 */
export function exportFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `wilds-sim-builds-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.json`;
}

/** 붙여 넣기용 글 (채팅에 바로 보내기 좋게) */
export function sheetToText(name: string, s: BuildSheet): string {
  const lines: string[] = [`■ ${name}`];
  if (s.weapon) {
    const a = s.weapon.artian;
    const stats = a
      ? ` [공격 ${a.attack ?? "?"} / 회심 ${a.affinity ?? "?"}%${a.element ? ` / ${a.element}` : ""}${a.setSkill ? ` / ${a.setSkill}` : ""}${a.groupSkill ? ` / ${a.groupSkill}` : ""}${a.memo ? ` / ${a.memo}` : ""}]`
      : "";
    lines.push(`무기: ${s.weapon.name} (${s.weapon.kind})${stats}${s.weapon.slots.length ? ` — ${s.weapon.slots.join(", ")}` : ""}`);
  } else lines.push("무기: 없음");
  for (const a of s.armor) lines.push(`${a.part}: ${a.name}${a.transcended ? " (한계돌파)" : ""}${a.slots.length ? ` — ${a.slots.join(", ")}` : ""}`);
  const t = s.talisman;
  if (!t) lines.push("호석: 없음");
  else if (t.kind === "제작") lines.push(`호석: ${t.name}`);
  else lines.push(`호석: 감정 R${t.rarity} ${t.skills.join(" / ")}${t.box !== undefined ? ` (상자 ${t.box + 1}번째)` : ""}${t.slots.length ? ` — ${t.slots.join(", ")}` : ""}`);
  lines.push(`스킬: ${s.skills.join(", ") || "없음"}`);
  if (s.bonuses.length) lines.push(`시리즈·그룹: ${s.bonuses.join(", ")}`);
  if (s.emptySlots.length) lines.push(`빈 슬롯: ${s.emptySlots.join(", ")}`);
  if (s.damage) lines.push(`기대 대미지 ${s.damage.hit} (공격 ${s.damage.attack}, 회심 ${s.damage.affinity}%${s.damage.sharpness ? `, 예리도 ${s.damage.sharpness}` : ""})`);
  if (s.problems.length) lines.push(`문제: ${s.problems.join(" / ")}`);
  return lines.join("\n");
}

// ---------------- 다시 불러오기 ----------------

function isBuild(b: unknown): b is Build {
  if (!b || typeof b !== "object") return false;
  const x = b as Partial<Build>;
  return (x.weaponId === null || typeof x.weaponId === "number") && Array.isArray(x.weaponDecorations) &&
    !!x.armor && typeof x.armor === "object" && (x.talisman === null || (typeof x.talisman === "object" && x.talisman !== undefined));
}

/** 내보낸 파일에서 빌드를 꺼낸다 */
export function buildsFromFile(text: string): { hunter: string; builds: { name: string; favorite: boolean; current: boolean; build: Build }[] } {
  let raw: Partial<BuildsFileV1>;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("JSON 파일이 아니에요");
  }
  if (raw?.format !== EXPORT_FORMAT) throw new Error("WildsSim 세팅 파일이 아니에요 (헌터 프로필 파일은 맨 위 프로필 줄에서 불러와요)");
  if (raw.version !== EXPORT_VERSION) throw new Error(`이 앱보다 새 형식(v${raw.version})이에요. 페이지를 새로 고쳐 보세요.`);
  if (!Array.isArray(raw.builds)) throw new Error("세팅 목록이 없어요");
  const builds = raw.builds
    .filter((b) => b && isBuild(b.build))
    .map((b) => ({ name: String(b.name ?? ""), favorite: !!b.favorite, current: !!b.current, build: structuredClone(b.build) }));
  return { hunter: String(raw.hunter ?? ""), builds };
}

/**
 * 파일의 세팅을 이 헌터의 저장한 세팅에 더한다. 장비가 똑같은 세팅이 이미 있으면 건너뛴다.
 * "지금 장비"로 내보낸 것은 이름이 없으니 "가져온 세팅"으로 짓는다.
 */
export function mergeImported(
  list: SavedBuild[],
  profileId: string,
  incoming: { name: string; favorite: boolean; current: boolean; build: Build }[],
  ix: GameIndex,
): { list: SavedBuild[]; added: number; skipped: number } {
  let out = list;
  let added = 0;
  let skipped = 0;
  for (const b of incoming) {
    if (out.some((s) => s.profileId === profileId && sameBuild(s.build, b.build))) {
      skipped++;
      continue;
    }
    const res = addSaved(out, profileId, b.build, b.current ? "가져온 세팅" : b.name, ix);
    out = res.list;
    if (b.favorite) out = out.map((s) => (s.id === res.saved.id ? { ...s, favorite: true } : s));
    added++;
  }
  return { list: out, added, skipped };
}
