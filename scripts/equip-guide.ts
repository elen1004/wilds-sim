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
  slotsRaw?: number | null;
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

/** 호석 슬롯 수: slotsRaw 의 천·백·십 자리 = 슬롯 크기 (예: 1100 = ①①, 2000 = ②), 모르면 null */
export function talismanSlotCount(it: { slotsRaw?: number | null }): number | null {
  const v = it.slotsRaw;
  if (typeof v !== "number") return null;
  return [Math.floor(v / 1000) % 10, Math.floor(v / 100) % 10, Math.floor(v / 10) % 10].filter((x) => x > 0).length;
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

/** 장식주 이름의 【n】 = 크기 */
export function decoSize(name: string): number | null {
  const m = name.match(/【(\d)】/);
  return m ? Number(m[1]) : null;
}

/** 슬롯 줄 앞 ①②③④ = 칸 크기 */
export function slotSize(line: string): number {
  const m = line.match(/[①②③④]/);
  return m ? "①②③④".indexOf(m[0]) + 1 : 3;
}

/**
 * 칸마다 끼울 장식주. 게임은 어느 칸에 끼웠는지 상관없으니, 이미 끼워진 것은 그 칸에 두고
 * 나머지 목표 장식주만 큰 것부터 빈 칸(또는 바꿀 칸)에 넣는다.
 */
export function assignSlots(now: (string | null)[], want: (string | null)[], sizes: number[]): (string | null)[] {
  const rest = want.filter((w): w is string => !!w).map(decoKey);
  const names = new Map(want.filter((w): w is string => !!w).map((w) => [decoKey(w), w]));
  const target: (string | null)[] = now.map((x) => {
    const i = x ? rest.indexOf(decoKey(x)) : -1;
    if (i < 0) return undefined as unknown as null;
    rest.splice(i, 1);
    return x;
  });
  rest.sort((a, b) => (decoSize(b) ?? 0) - (decoSize(a) ?? 0));
  const open = target.map((t, s) => (t === undefined ? s : -1)).filter((s) => s >= 0);
  for (const r of rest) {
    // 들어가는 칸 중 가장 작은 칸
    const fit = open.filter((s) => (sizes[s] ?? 3) >= (decoSize(r) ?? 1)).sort((a, b) => (sizes[a] ?? 3) - (sizes[b] ?? 3))[0];
    if (fit === undefined) continue;
    target[fit] = names.get(r) ?? r;
    open.splice(open.indexOf(fit), 1);
  }
  return target.map((t) => (t === undefined ? null : t));
}

/** 장식주 편집 화면에서 부위 순서 (부위마다 3줄): 무기 0, 보조 무기 1, 머리 2 … 다리 6, 호석 7 */
const EDIT_PART: Record<string, number> = { head: 2, chest: 3, arms: 4, waist: 5, legs: 6 };
export function editPart(it: Item): number {
  if (it.kind === "weapon") return 0;
  if (it.kind === "talisman") return 7;
  return EDIT_PART[it.part ?? ""] ?? 8;
}

/** 스킬 거르기 목록(한 페이지 16줄)에서 위치 → "2페이지 15번째" */
export function listPos(list: string[], name: string): string | null {
  const i = list.indexOf(name);
  return i < 0 ? null : `${Math.floor(i / 16) + 1}페이지 ${(i % 16) + 1}번째`;
}

/** 게임 데이터에서 뽑은 화면 목록 정보 (public/data/wilds-data.json) */
export type GameInfo = {
  deco: Map<string, { kind: "weapon" | "armor"; size: number }>;
  /** 시뮬 스킬 번호 → 한글 이름 (예전 세팅 파일의 아티아 보너스 skill id 풀기) */
  skillName?: Map<number, string>;
  skillOfDeco: Map<string, string>;
  /** 무기 장식주 거르기 스킬 목록 = 무기 장식주에 붙은 스킬, 가나다순 (2026-12-17 화면 1·2페이지와 일치) */
  weaponSkills: string[];
  /** 방어구 장식주 거르기 스킬 목록 */
  armorSkills: string[];
  /** 호석 거르기 스킬 목록 = 감정 호석에 붙을 수 있는 스킬, 가나다순 (화면 1·2페이지와 일치) */
  talismanSkills: string[];
};

type GameData = {
  skills: { id: number; name: { ko: string } }[];
  decorations: { name: { ko: string }; kind: "weapon" | "armor"; slot: number; skills: { skillId: number; level: number }[] }[];
  talismanPool: { groups: { skills: { skillId: number }[] }[] };
};

export function gameInfo(data: GameData): GameInfo {
  const skillName = new Map(data.skills.map((s) => [s.id, s.name.ko]));
  const deco = new Map<string, { kind: "weapon" | "armor"; size: number }>();
  const skillOfDeco = new Map<string, string>();
  const weapon = new Set<string>();
  const armor = new Set<string>();
  for (const d of data.decorations) {
    deco.set(decoKey(d.name.ko), { kind: d.kind, size: d.slot });
    // 여러 스킬이 붙은 장식주는 첫 스킬로 거른다
    const first = skillName.get(d.skills[0]?.skillId);
    if (first) skillOfDeco.set(decoKey(d.name.ko), first);
    for (const s of d.skills) {
      const n = skillName.get(s.skillId);
      if (n) (d.kind === "weapon" ? weapon : armor).add(n);
    }
  }
  const tal = new Set<string>();
  for (const g of data.talismanPool.groups) for (const s of g.skills) {
    const n = skillName.get(s.skillId);
    if (n) tal.add(n);
  }
  const sorted = (x: Set<string>) => [...x].sort();
  return { deco, skillOfDeco, weaponSkills: sorted(weapon), armorSkills: sorted(armor), talismanSkills: sorted(tal), skillName };
}

/** 실행 계획(scripts/equip-plan.ts)용 구조 정보: 지시서 글과 같은 계산 결과 */
export type RunInfo = {
  weapon?: { kind: string; index: number; name: string };
  armor: { part: string; index: number; name: string }[];
  talisman?: { equipped: boolean; skills: { nameKo: string | null; level: number }[]; filterSkill: string | null; filterIndex: number | null; at: number; sameSkills: number; slotCount?: number | null; bySlots?: boolean; filterCount?: number | null };
  removeAll: boolean;
  decos: { editIndex: number; want: string; listIndex: number | null; donor: string | null }[];
};

/** next = 이 세트를 다 끼운 뒤의 상자 (장착 표시·장식주·재고를 고친 사본). 여러 세트를 이어서 계획할 때 다음 세트의 입력으로 쓴다 */
type Plan = { lines: string[]; warnings: string[]; run: RunInfo; next: BoxFile };

export function makeGuide(build: ExportedBuild, box: BoxFile, artian: ArtianInfo[] = [], game?: GameInfo): Plan {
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
  const chosen: { label: string; item: Item; want: (string | null)[]; sizes: number[] }[] = [];
  const run: RunInfo = { armor: [], removeAll: false, decos: [] };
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
    // 아티아 보너스(시리즈·그룹 스킬)로도 가른다: 예전 세팅 파일은 sheet 에 artian 수치가 없고 build.weaponBonus(스킬 번호)만 있음
    // (2026-12-20 거극주혼 건랜스: 같은 이름의 독속성·암기소의 힘 무기를 골랐던 문제)
    const bonus = (build.build as { weaponBonus?: { set?: number; group?: number } } | undefined)?.weaponBonus;
    const bonusNames = [a?.setSkill ?? (bonus?.set !== undefined ? game?.skillName?.get(bonus.set) : undefined), a?.groupSkill ?? (bonus?.group !== undefined ? game?.skillName?.get(bonus.group) : undefined)].filter((x): x is string => !!x);
    if (bonusNames.length && cands.length > 1 && artian.length) {
      const same = cands.filter((c) => {
        const info = artian.find((x) => x.box === c.box) as (ArtianInfo & { skills?: { nameKo: string | null }[] | null }) | undefined;
        const names = (info?.skills ?? []).map((x) => x.nameKo);
        return bonusNames.every((n) => names.includes(n));
      });
      if (same.length) cands = same;
      else warnings.push(`무기 ${name}: 보너스 스킬 ${bonusNames.join("·")} 이 붙은 것을 상자에서 못 찾음`);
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
      chosen.push({ label: `무기 ${name}`, item: it, want, sizes: sheet.weapon.slots.map(slotSize) });
      run.weapon = { kind: sheet.weapon.kind, index: list.indexOf(it), name };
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
    chosen.push({ label: `${a.part} ${a.name}`, item: it, want, sizes: a.slots.map(slotSize) });
    run.armor.push({ part: a.part, index: list.indexOf(it), name: a.name });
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
      if (rare) {
        const pos = rare.nameKo && game ? listPos(game.talismanSkills, rare.nameKo) : null;
        // 거른 뒤 순서는 희귀도 높은 것 → 상자 번호 순으로 보임 (2026-12-17 도전자로 확인, 고정 호석이 끼면 한 칸 밀릴 수 있음)
        const same = box.items
          .filter((i) => i.kind === "talisman" && i.skills?.some((s) => s.id === rare.id))
          .sort((a, b) => (b.rarity ?? 0) - (a.rarity ?? 0) || a.box - b.box);
        const at = same.findIndex((i) => i.box === it.box);
        lines.push(`  - 찾는 법: X → 장비 스킬 → **${rare.nameKo}**${pos ? ` (${pos})` : ""} 로 거르기 (이 스킬 호석 ${rare.n}개가 앞에 모임)`);
        if (at >= 0) lines.push(`  - 거른 뒤 **${position(at).text}** 근처 (한두 칸 밀릴 수 있으니 오른쪽 세부 정보의 스킬로 확인)`);
      }
      const key = (i: Item) => (i.skills ?? []).map((s) => `${s.id}:${s.level}`).sort().join(",");
      run.talisman = {
        equipped: equippedNow.get(it.box) === 6,
        skills: (it.skills ?? []).map((s) => ({ nameKo: s.nameKo, level: s.level })),
        filterSkill: rare?.nameKo ?? null,
        filterIndex: rare?.nameKo && game ? game.talismanSkills.indexOf(rare.nameKo) : null,
        at: rare ? box.items.filter((i) => i.kind === "talisman" && i.skills?.some((s) => s.id === rare.id)).sort((a, b) => (b.rarity ?? 0) - (a.rarity ?? 0) || a.box - b.box).findIndex((i) => i.box === it.box) : -1,
        sameSkills: box.items.filter((i) => i.kind === "talisman" && key(i) === key(it)).length,
        slotCount: talismanSlotCount(it),
        filterCount: rare?.n ?? null,
        // 스킬이 같은 호석끼리 슬롯 수가 다르면 화면의 슬롯 수(slots00/slots02)로 가른다
        bySlots: box.items.some((i) => i.kind === "talisman" && i.box !== it.box && key(i) === key(it) && talismanSlotCount(i) !== talismanSlotCount(it)),
      };
      chosen.push({ label: "호석", item: it, want: t.slots.map(slotDeco), sizes: t.slots.map(slotSize) });
    }
  } else if (t) {
    lines.push(`- 제작 호석 **${t.name}**`);
  }
  lines.push("");

  // 장식주: 칸마다 지금 것과 목표를 비교해 "편집 화면 몇 번째 줄 → 목록 어디" 로 안내한다.
  // 모자라는 것은 남는 재고 → 다른 장비 순으로 가져온다. 안내 순서(화면 위→아래)대로 재고 수를 따라간다.
  lines.push("## 4. 장식주", "");
  lines.push("장비 변경 목록에서 아무 부위에 올리고 → 방향키 오른쪽 = 장식주 편집 화면. 줄 번호는 맨 위부터 셉니다 (무기 1~3, 보조 무기 4~6, 머리 7~9, 몸통 10~12, 팔 13~15, 허리 16~18, 다리 19~21, 호석 22~24 — 빈 칸도 한 줄).", "");
  // 장식주 계획: removeAll 이면 편집 화면에서 R(서브 메뉴) → 모두 해제 한 뒤 처음부터 채운다.
  // 처음부터 채우는 횟수(+해제 1번)가 줄마다 바꾸는 횟수보다 적을 때만 모두 해제를 권한다 (고른 장비끼리 장식주를 주고받아 빼 오기 확인 창이 줄어드는 경우 등).
  const planDecos = (removeAll: boolean) => {
    const free = new Map<number, number>();
    for (const d of box.decorations) free.set(d.id, d.free);
    // 끼운 뒤 장비마다 장식주 (다음 세트 계획용)
    const final = new Map<number, number[]>();
    for (const c of chosen) final.set(c.item.box, removeAll ? c.item.decorations.map(() => -1) : [...c.item.decorations]);
    const finalOf = (it: Item) => {
      if (!final.has(it.box)) final.set(it.box, [...it.decorations]);
      return final.get(it.box)!;
    };
    // 모두 해제: 고른 장비(지금 장착한 것)에 낀 장식주가 전부 남는 재고로 돌아간다
    if (removeAll) for (const c of chosen) for (const id of c.item.decorations) if (id >= 0) free.set(id, (free.get(id) ?? 0) + 1);
    const chosenBoxes = new Set(chosen.map((c) => c.item.box));
    const donors = (id: number) =>
      box.items
        .filter((i) => !chosenBoxes.has(i.box) && i.decorations.includes(id))
        .sort((a, b) => (a.equipped !== undefined ? 1 : 0) - (b.equipped !== undefined ? 1 : 0) || a.box - b.box);
    const taken = new Map<number, number>();
    let filterNow: string | null = null; // 무기 장식주 목록은 칸을 옮겨도 거르기가 유지된다
    let changed = 0;
    const fills: { want: string; row: number; where: string }[] = [];
    const actions: RunInfo["decos"] = [];
    const out: string[] = [];
    const warns: string[] = [];
    const ordered = [...chosen].sort((a, b) => editPart(a.item) - editPart(b.item));
    for (const c of ordered) {
      const partIx = editPart(c.item);
      const n = Math.max(c.want.length, c.item.decorations.length);
      const nowAt = (s: number) => (!removeAll && (c.item.decorations[s] ?? -1) >= 0 ? decoName(c.item.decorations[s]) : null);
      const target = assignSlots(Array.from({ length: n }, (_, s) => nowAt(s)), c.want, c.sizes);
      const steps: string[] = [];
      for (let s = 0; s < n; s++) {
        const now = nowAt(s);
        const want = target[s];
        if (decoKey(now ?? "") === decoKey(want ?? "")) continue;
        const row = partIx * 3 + s + 1;
        const head = `${row}번째 줄 (${s + 1}번 칸): ${now ?? "빈 칸"} → `;
        if (!want) {
          steps.push(`${head}목표엔 없음 (그대로 둬도 되고, X로 해제)`);
          continue;
        }
        const d = decoByName.get(decoKey(want));
        if (!d) {
          warns.push(`장식주 ${want}: 가진 게 없음`);
          steps.push(`${head}**${want}** — 가진 게 없어요`);
          continue;
        }
        const info = game?.deco.get(decoKey(want));
        const slotSize = decoSize(want) ?? 3;
        const f = free.get(d.id) ?? 0;
        let where: string;
        let filterText = "";
        // 장식품 BOX "기본" 정렬 목록에서 위치 (무기·방어구 장식주 따로, 칸 크기 이하, 큰 것 → 게임 정렬 번호, 남는 재고가 있는 것만)
        const kind = info?.kind ?? (partIx === 0 ? "weapon" : "armor");
        const defaultList = box.decorations
          .filter((x) => x.nameKo && (free.get(x.id) ?? 0) > 0 && game?.deco.get(decoKey(x.nameKo))?.kind === kind && (decoSize(x.nameKo) ?? 9) <= (c.sizes[s] ?? slotSize))
          .sort((a, b) => (decoSize(b.nameKo!) ?? 0) - (decoSize(a.nameKo!) ?? 0) || (a.sortId ?? 1e9) - (b.sortId ?? 1e9));
        const listIndex = game ? defaultList.findIndex((x) => x.id === d.id) : -1;
        if (info?.kind === "weapon" || (!info && partIx === 0)) {
          const skill = game?.skillOfDeco.get(decoKey(want)) ?? null;
          const pos = skill && game ? listPos(game.weaponSkills, skill) : null;
          filterText = skill === filterNow ? `거르기 **${skill}** 그대로` : skill ? `X → 장비 스킬 → **${skill}**${pos ? ` (${pos})` : ""}` : "X → 장비 스킬로 거르기";
          filterNow = skill;
          where = `${filterText} → "숫자만 있는" ${want} 줄`;
        } else {
          // 방어구 장식주 목록 (정렬 "기본") = 칸 크기 이하 장식주를 큰 것 → 게임 정렬 번호 순, 남는 재고가 있는 것만
          const slot = c.sizes[s] ?? slotSize;
          const list = box.decorations
            .filter((x) => x.nameKo && (free.get(x.id) ?? 0) > 0 && game?.deco.get(decoKey(x.nameKo))?.kind === "armor" && (decoSize(x.nameKo) ?? 9) <= slot)
            .sort((a, b) => (decoSize(b.nameKo!) ?? 0) - (decoSize(a.nameKo!) ?? 0) || (a.sortId ?? 1e9) - (b.sortId ?? 1e9));
          const i = list.findIndex((x) => x.id === d.id);
          const skill = game?.skillOfDeco.get(decoKey(want));
          where =
            i >= 0 && game
              ? `목록(정렬 기본) **${Math.floor(i / 12) + 1}페이지 ${(i % 12) + 1}번째** 줄${i >= 12 && skill ? ` (또는 X → 장비 스킬 → ${skill}${listPos(game.armorSkills, skill) ? ` (${listPos(game.armorSkills, skill)})` : ""} → 맨 위 줄)` : ""}`
              : `"숫자만 있는" ${want} 줄`;
        }
        const fin = finalOf(c.item);
        while (fin.length <= s) fin.push(-1);
        fin[s] = d.id;
        if (f > 0) {
          free.set(d.id, f - 1);
          steps.push(`${head}**${want}**: ${where}`);
          fills.push({ want, row, where });
          actions.push({ editIndex: row - 1, want, listIndex: listIndex >= 0 ? listIndex : null, donor: null });
        } else {
          const used = taken.get(d.id) ?? 0;
          const donor = donors(d.id)[used];
          taken.set(d.id, used + 1);
          if (!donor) {
            warns.push(`장식주 ${want}: 재고도 다른 장비에도 없음`);
            steps.push(`${head}**${want}** — 재고가 없고 빼 올 장비도 없어요`);
          } else {
            const from = donor.kind === "armor" ? `${PART_KO[donor.part!] ?? ""} ${donor.nameKo}` : donor.kind === "talisman" ? "호석" : `${donor.nameKo}`;
            actions.push({ editIndex: row - 1, want, listIndex: null, donor: from });
            const dfin = finalOf(donor);
            const di = dfin.indexOf(d.id);
            if (di >= 0) dfin[di] = -1;
            const filter = filterText ? `${filterText} → ` : `X → 장비 스킬 → ${game?.skillOfDeco.get(decoKey(want)) ?? "스킬"} 로 거른 뒤 `;
            steps.push(`${head}**${want}**: ${filter}"장착 중인 장비: ${from}" 줄에서 빼 오기 (줄에 올리면 화면 아래에 장비 이름이 나와요)${donor.equipped !== undefined ? " — 지금 장착 중인 장비라 주의" : ""}`);
          }
        }
        if (now) {
          const old = decoByName.get(decoKey(now));
          if (old) free.set(old.id, (free.get(old.id) ?? 0) + 1);
        }
      }
      if (!steps.length) {
        out.push(`- ${c.label}: 그대로`);
        continue;
      }
      changed += steps.length;
      out.push(`- **${c.label}**`, ...steps.map((x) => `  - ${x}`));
    }
    return { out, changed, warns, fills, actions, final, free };
  };
  const keep = planDecos(false);
  const fresh = planDecos(true);
  // 비용 = 채울 칸 수 + 빼 오기(확인 창) 수, 모두 해제는 +1 (R → 해제 → 확인)
  const cost = (p: { out: string[] }) => p.out.filter((l) => l.startsWith("  - ") && !l.includes("목표엔 없음")).length + p.out.filter((l) => l.includes("빼 오기")).length;
  // 고른 장비끼리 장식주를 주고받아야 하면 줄마다 바꾸기로는 재고가 모자라 보이니, 그때도 모두 해제
  const useAll = keep.changed > 0 && (fresh.warns.length < keep.warns.length || (fresh.warns.length === keep.warns.length && cost(fresh) + 1 < cost(keep)));
  const plan = useAll ? fresh : keep;
  run.removeAll = useAll;
  run.decos = plan.actions;
  if (useAll) lines.push(`**먼저 모두 해제**: 장식주 편집 화면에서 R(서브 메뉴) → 장식품 모두 해제. 바꿀 칸이 ${keep.changed}개라 빈 칸 ${fresh.changed}개를 처음부터 채우는 게 빨라요.`, "");
  lines.push(...plan.out);
  // 같은 장식주는 목록 위치(거르기)가 같으니 몰아서 넣고, 다 넣은 뒤 한 번만 확인 (2026-12-18 사용자 제안)
  const groups = new Map<string, { rows: number[]; where: string }>();
  for (const f of plan.fills) {
    const g = groups.get(f.want);
    if (g) g.rows.push(f.row);
    else groups.set(f.want, { rows: [f.row], where: f.where });
  }
  if ([...groups.values()].some((g) => g.rows.length > 1)) {
    lines.push("", "### 빠른 순서: 같은 장식주 몰아 넣기", "", "많이 넣는 것부터, 같은 장식주는 줄만 바꿔 가며 연달아 넣고 마지막에 한 번만 확인하세요. 재고에서 넣는 것만 적었어요(빼 오기는 위 목록대로).", "");
    for (const [want, g] of [...groups.entries()].sort((a, b) => b[1].rows.length - a[1].rows.length)) {
      lines.push(`- **${want}** ×${g.rows.length}: ${g.rows.map((r) => `${r}번째`).join(", ")} 줄 — ${g.where}`);
    }
  }
  warnings.push(...plan.warns);
  const allSame = plan.changed === 0;
  if (allSame) lines.push("", "장식주는 모두 이미 맞게 끼워져 있어요.");
  if (warnings.length) lines.push("", "## 확인할 것", "", ...warnings.map((w) => `- ${w}`));
  return { lines, warnings, run, next: nextBox(box, chosen.map((c) => c.item), plan.final, plan.free) };
}

/** 세트를 끼운 뒤의 상자: 고른 장비에 장착 표시(무기 0, 머리~다리 1~5, 호석 6), 장식주 배치와 남는 재고를 바꾼 사본 */
export function nextBox(box: BoxFile, chosen: Item[], final: Map<number, number[]>, free: Map<number, number>): BoxFile {
  const slotOf = (it: Item) => (it.kind === "weapon" ? 0 : it.kind === "talisman" ? 6 : ({ head: 1, chest: 2, arms: 3, waist: 4, legs: 5 } as Record<string, number>)[it.part ?? ""]);
  const slots = new Map<number, number>();
  for (const it of chosen) {
    const sl = slotOf(it);
    if (sl !== undefined) slots.set(sl, it.box);
  }
  const items = box.items.map((it) => {
    const out: Item = { ...it, decorations: final.get(it.box) ?? [...it.decorations] };
    if (out.equipped !== undefined && slots.has(out.equipped) && slots.get(out.equipped) !== it.box) delete out.equipped;
    for (const [sl, b] of slots) if (b === it.box) out.equipped = sl;
    return out;
  });
  const decorations = box.decorations.map((d) => {
    const f = free.get(d.id) ?? d.free;
    return { ...d, free: f, inUse: d.inUse + d.free - f };
  });
  return { ...box, items, decorations };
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
  const data = JSON.parse(readFileSync(new URL("../public/data/wilds-data.json", import.meta.url), "utf8")) as GameData;
  for (const b of list) console.log(makeGuide(b, box, artian, gameInfo(data)).lines.join("\n"));
}
