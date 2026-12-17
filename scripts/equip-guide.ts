// 장착 위치 안내 지시서: 시뮬 세팅 파일 + 게임 장비 상자 덤프(box.json) → "어느 페이지 몇 번째 칸" 지시서 (Markdown).
//
// 게임 상자 화면(정렬 "기본")은 무기는 무기종별, 방어구는 부위별로 게임 정렬 번호(SortId) → 상자 번호 순서로 보여 준다.
// 한 페이지 = 6열 × 9행 = 54칸. 2026-12-17 랜스 상자 9칸·머리 상자 5칸을 화면과 맞춰 확인함.
//
// 쓰는 법:
//   node scripts/equip-guide.ts <wilds-sim-builds.json> <box.json> [talismans.json] [세팅 이름] > 지시서.md
//   box.json 은 F9 덤프(exporter/reframework/autorun/WildsSimEquippedDump.lua)가 같이 저장한다.
//   talismans.json(호석 내보내기)은 같은 이름의 고마 아티아 무기를 수치로 가를 때 쓴다.
//   box.json·talismans.json 은 개인 파일이라 저장소에 올리지 않는다.

import { readFileSync } from "node:fs";
import type { BuildsFileV1, ExportedBuild } from "../src/core/buildExport.ts";

type Deco = { id: number; nameKo: string | null; free: number; inUse: number; sortId: number | null };
type Item = {
  box: number;
  kind: "weapon" | "armor" | "talisman" | "other";
  weaponType?: number;
  nameKo?: string | null;
  part?: string;
  transcended?: boolean | null;
  sortId?: number | null;
  rarity?: number;
  skills?: { id: number; level: number; nameKo: string | null }[] | null;
  decorations: number[];
  equipped?: number;
};
type BoxFile = { format: "wilds-sim-box"; dumpedAt: string; items: Item[]; decorations: Deco[] };
type ArtianInfo = { box: number; attack: number; affinity: number; element: string | null; elementValue: number | null };

const PER_PAGE = 54;
const COLS = 6;
const WEAPON_TYPE: Record<string, number> = {
  대검: 0, 한손검: 1, 쌍검: 2, 태도: 3, 해머: 4, 수렵피리: 5, 랜스: 6, 건랜스: 7, 슬래시액스: 8, 차지액스: 9, 조충곤: 10, 활: 11, 헤비보우건: 12, 라이트보우건: 13,
};
const PART: Record<string, string> = { 머리: "head", 몸통: "chest", 팔: "arms", 허리: "waist", 다리: "legs" };
const PART_KO: Record<string, string> = { head: "머리", chest: "몸통", arms: "팔", waist: "허리", legs: "다리" };
const ELEMENT_KO: Record<string, string> = { fire: "불", water: "물", ice: "얼음", thunder: "번개", dragon: "용", poison: "독", paralysis: "마비", sleep: "수면", blast: "폭파" };
const EQUIP_SLOT_KO = ["무기", "머리", "몸통", "팔", "허리", "다리", "호석"];

/** 슬롯 줄 "③ 공격주Ⅲ【3】" / "방어구② 역습주【2】" → 장식주 이름 (빈 슬롯은 null) */
export function slotDeco(line: string): string | null {
  const name = line.replace(/^(무기|방어구)?[①②③④]\s*/, "").trim();
  return name === "" || name.startsWith("(") ? null : name;
}

/** 상자 안 순번 → "2페이지 3행 4열" */
export function position(index: number): { page: number; row: number; col: number; text: string } {
  const page = Math.floor(index / PER_PAGE) + 1;
  const inPage = index % PER_PAGE;
  const row = Math.floor(inPage / COLS) + 1;
  const col = (inPage % COLS) + 1;
  return { page, row, col, text: `${page}페이지 ${row}행 ${col}열` };
}

/** 게임 상자 화면 순서 (정렬 "기본"): 게임 정렬 번호 → 상자 번호 */
export function screenOrder(items: Item[]): Item[] {
  return [...items].sort((a, b) => (a.sortId ?? 1e9) - (b.sortId ?? 1e9) || a.box - b.box);
}

const decoKey = (n: string) => n.replace(/\s/g, "");

type Plan = { lines: string[]; warnings: string[] };

export function makeGuide(build: ExportedBuild, box: BoxFile, artian: ArtianInfo[] = []): Plan {
  const sheet = build.sheet;
  const lines: string[] = [];
  const warnings: string[] = [];
  const decoByName = new Map<string, Deco>();
  const decoById = new Map<number, Deco>();
  for (const d of box.decorations) {
    if (d.nameKo) decoByName.set(decoKey(d.nameKo), d);
    decoById.set(d.id, d);
  }
  const decoName = (id: number) => decoById.get(id)?.nameKo ?? `장식주 #${id}`;
  const chosen: { label: string; item: Item; want: (string | null)[] }[] = [];
  const equippedNow = new Map<number, number>();
  for (const it of box.items) if (it.equipped !== undefined) equippedNow.set(it.box, it.equipped);

  // 장식주가 많이 맞는 것 → 지금 장착 중인 것 → 상자 번호 순
  const decoScore = (it: Item, want: (string | null)[]) => {
    const have = it.decorations.filter((d) => d >= 0).map((d) => decoKey(decoName(d)));
    let score = 0;
    for (const w of want) {
      if (!w) continue;
      const i = have.indexOf(decoKey(w));
      if (i >= 0) { score++; have.splice(i, 1); }
    }
    return score;
  };
  const pick = (cands: Item[], want: (string | null)[]) =>
    [...cands].sort((a, b) => decoScore(b, want) - decoScore(a, want) || (equippedNow.has(b.box) ? 1 : 0) - (equippedNow.has(a.box) ? 1 : 0) || a.box - b.box)[0];

  lines.push(`# ${build.name} 장착 위치 안내`, "");
  lines.push(`상자 덤프: ${box.dumpedAt}. 상자 정렬을 **기본**으로 두고 보세요 (X → 맨 아래 "기본"). 한 페이지 = 6열 × 9행, 페이지는 Q/E. 상자는 지금 낀 장비가 있는 페이지로 열리니 아래 페이지 표시를 보고 넘기세요.`, "");

  // 무기
  if (sheet.weapon) {
    const name = sheet.weapon.name.replace(/\s*\((고마 )?아티아\)$/, "");
    const type = WEAPON_TYPE[sheet.weapon.kind];
    const list = screenOrder(box.items.filter((i) => i.kind === "weapon" && i.weaponType === type));
    let cands = list.filter((i) => i.nameKo === name);
    const want = sheet.weapon.slots.map(slotDeco);
    const a = sheet.weapon.artian;
    if (a && cands.length > 1 && artian.length) {
      const [elemKo, elemVal] = (a.element ?? "").split(" ");
      const same = cands.filter((c) => {
        const info = artian.find((x) => x.box === c.box);
        if (!info) return false;
        const e = info.element ? `${ELEMENT_KO[info.element] ?? info.element}` : "";
        return info.attack === a.attack && info.affinity === a.affinity && (!elemKo || (e === elemKo && (info.elementValue ?? 0) * 10 === Number(elemVal)));
      });
      if (same.length) cands = same;
    }
    lines.push("## 1. 무기", "");
    if (!cands.length) {
      warnings.push(`무기 ${name} 를 상자에서 못 찾음`);
      lines.push(`- ${sheet.weapon.kind} **${name}**: 상자에서 못 찾았어요.`);
    } else {
      const it = pick(cands, want);
      const pos = position(list.indexOf(it));
      const stats = a ? ` (공격 ${a.attack} · 회심 ${a.affinity}%${a.element ? ` · ${a.element}` : ""})` : "";
      lines.push(`- 메인 무기 칸 → 무기종 **${sheet.weapon.kind}** → **${pos.text}**: ${name}${stats}${equippedNow.get(it.box) === 0 ? " ← 지금 장착 중" : ""}`);
      if (cands.length > 1) lines.push(`  - 같은 이름 ${cands.length}개 중 장식주가 가장 많이 맞는 것. 오른쪽 세부 정보에서 수치를 확인하세요.`);
      chosen.push({ label: `무기 ${name}`, item: it, want });
    }
    lines.push("");
  }

  // 방어구
  lines.push("## 2. 방어구", "");
  for (const a of sheet.armor) {
    const part = PART[a.part];
    const list = screenOrder(box.items.filter((i) => i.kind === "armor" && i.part === part));
    let cands = list.filter((i) => i.nameKo === a.name);
    if (a.transcended) {
      const t = cands.filter((i) => i.transcended);
      if (t.length) cands = t;
      else warnings.push(`${a.part} ${a.name}: 한계돌파한 것이 없음`);
    }
    const want = a.slots.map(slotDeco);
    if (!cands.length) {
      warnings.push(`${a.part} ${a.name} 를 상자에서 못 찾음`);
      lines.push(`- ${a.part} **${a.name}**: 상자에서 못 찾았어요.`);
      continue;
    }
    const it = pick(cands, want);
    const pos = position(list.indexOf(it));
    const now = equippedNow.get(it.box);
    lines.push(`- ${a.part} → **${pos.text}**: ${a.name}${a.transcended ? " (한계돌파)" : ""}${now !== undefined && EQUIP_SLOT_KO[now] === a.part ? " ← 지금 장착 중" : ""}${cands.length > 1 ? ` (같은 이름 ${cands.length}개)` : ""}`);
    chosen.push({ label: `${a.part} ${a.name}`, item: it, want });
  }
  lines.push("");

  // 호석
  lines.push("## 3. 호석", "");
  const t = sheet.talisman;
  if (t && t.kind === "감정") {
    const it = t.box !== undefined ? box.items.find((i) => i.box === t.box && i.kind === "talisman") : undefined;
    const skills = t.skills.join(" · ");
    if (!it) {
      warnings.push(`호석(${skills})을 상자 번호로 못 찾음`);
      lines.push(`- 감정 호석 R${t.rarity} ${skills}: 상자 번호로 못 찾았어요. X → 장비 스킬 정렬로 찾으세요.`);
    } else {
      // 가진 호석 중 그 스킬이 붙은 게 가장 적은 스킬로 정렬하면 빨리 찾는다
      const owners = (id: number) => box.items.filter((i) => i.kind === "talisman" && i.skills?.some((s) => s.id === id)).length;
      const rare = [...(it.skills ?? [])].map((s) => ({ ...s, n: owners(s.id) })).sort((x, y) => x.n - y.n)[0];
      lines.push(`- 감정 호석 R${t.rarity} **${skills}**${equippedNow.get(it.box) === 6 ? " ← 지금 장착 중" : ""}`);
      if (rare) lines.push(`  - 찾는 법: X → 장비 스킬 → **${rare.nameKo}** 로 정렬 (이 스킬 호석 ${rare.n}개가 앞에 모임)`);
      chosen.push({ label: "호석", item: it, want: t.slots.map(slotDeco) });
    }
  } else if (t) {
    lines.push(`- 제작 호석 **${t.name}**`);
  }
  lines.push("");

  // 장식주: 고른 장비의 지금 장식주와 목표를 비교하고, 모자라는 것은 남는 재고 → 다른 장비 순으로 가져온다
  lines.push("## 4. 장식주", "");
  const free = new Map<number, number>();
  for (const d of box.decorations) free.set(d.id, d.free);
  const chosenBoxes = new Set(chosen.map((c) => c.item.box));
  // 고른 장비에서 빠지는 장식주는 재고로 돌아온다
  const changes: { label: string; now: string[]; want: string[]; add: string[] }[] = [];
  for (const c of chosen) {
    const now = c.item.decorations.filter((d) => d >= 0).map(decoName);
    const want = c.want.filter((w): w is string => !!w);
    const rest = [...now.map(decoKey)];
    const add: string[] = [];
    for (const w of want) {
      const i = rest.indexOf(decoKey(w));
      if (i >= 0) rest.splice(i, 1);
      else add.push(w);
    }
    for (const r of rest) {
      const d = decoByName.get(r);
      if (d) free.set(d.id, (free.get(d.id) ?? 0) + 1);
    }
    changes.push({ label: c.label, now, want, add });
  }
  const donors = (id: number) =>
    box.items
      .filter((i) => !chosenBoxes.has(i.box) && i.decorations.includes(id))
      .sort((a, b) => (a.equipped !== undefined ? 1 : 0) - (b.equipped !== undefined ? 1 : 0) || a.box - b.box);
  const taken = new Map<number, number>();
  let allSame = true;
  for (const ch of changes) {
    if (!ch.add.length && ch.now.length === ch.want.length) {
      lines.push(`- ${ch.label}: 그대로 (${ch.want.join(", ") || "없음"})`);
      continue;
    }
    allSame = false;
    lines.push(`- **${ch.label}**: 지금 [${ch.now.join(", ") || "없음"}] → 목표 [${ch.want.join(", ")}]`);
    for (const w of ch.add) {
      const d = decoByName.get(decoKey(w));
      if (!d) {
        warnings.push(`장식주 ${w}: 가진 게 없음`);
        lines.push(`  - ${w}: 가진 게 없어요`);
        continue;
      }
      const f = free.get(d.id) ?? 0;
      if (f > 0) {
        free.set(d.id, f - 1);
        lines.push(`  - ${w}: 남는 재고에서 (목록 맨 위 "숫자만 있는" 줄)`);
        continue;
      }
      const used = taken.get(d.id) ?? 0;
      const donor = donors(d.id)[used];
      taken.set(d.id, used + 1);
      if (!donor) {
        warnings.push(`장식주 ${w}: 재고도 다른 장비에도 없음`);
        lines.push(`  - ${w}: 재고가 없고 빼 올 장비도 없어요`);
      } else {
        const where = donor.kind === "armor" ? `${PART_KO[donor.part!] ?? ""} ${donor.nameKo}` : donor.kind === "talisman" ? "호석" : `${donor.nameKo}`;
        lines.push(`  - ${w}: **"장착 중인 장비: ${where}"** 줄에서 빼 오기${donor.equipped !== undefined ? " (지금 장착 중인 장비라 주의)" : ""}`);
      }
    }
  }
  if (allSame) lines.push("", "장식주는 모두 이미 맞게 끼워져 있어요.");
  lines.push("", "장식주 화면에서 X → 장비 스킬 → 스킬 이름으로 거르면 빨리 찾아요.");
  if (warnings.length) lines.push("", "## 확인할 것", "", ...warnings.map((w) => `- ${w}`));
  return { lines, warnings };
}

if (import.meta.main) {
  const [buildsPath, boxPath, talismansPath, wanted] = process.argv.slice(2);
  if (!buildsPath || !boxPath) {
    console.error("node scripts/equip-guide.ts <wilds-sim-builds.json> <box.json> [talismans.json] [세팅 이름]");
    process.exit(1);
  }
  const builds = JSON.parse(readFileSync(buildsPath, "utf8")) as BuildsFileV1;
  const box = JSON.parse(readFileSync(boxPath, "utf8")) as BoxFile;
  const artian = talismansPath && talismansPath !== "-" ? ((JSON.parse(readFileSync(talismansPath, "utf8")) as { artian?: ArtianInfo[] }).artian ?? []) : [];
  const list = wanted ? builds.builds.filter((b) => b.name === wanted) : builds.builds.filter((b) => b.current).concat(builds.builds.filter((b) => !b.current)).slice(0, 1);
  if (!list.length) throw new Error(`세팅 "${wanted}" 없음`);
  for (const b of list) console.log(makeGuide(b, box, artian).lines.join("\n"));
}
