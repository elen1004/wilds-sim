// 감정 호석 생성표: 어떤 레어도에서 어떤 스킬·레벨·슬롯 조합이 나올 수 있는지.
// 게임 데이터 추출본 MHWS-in-json (dzxrly/MHWS-in-json, MIT) 의 RandomAmulet* 표를 받아서 정리한다.
//
// 표 구조 (2026-12-16 해석, 실제 호석 960개로 대조):
//   RandomAmuletPtTable: 한 줄 = 호석 "틀". _AmuletType(레어도), _SkillPt_01~03(스킬 1~3을 뽑는 묶음 번호, 0=없음), _SlotPt(슬롯 모양 번호)
//   RandomAmuletLotSkillTable: 한 줄 = 묶음 번호(_SkillPt)에 들어 있는 스킬 하나·레벨. _SkillType 의 [숫자] = 스킬 고정 번호 = MHDB gameId
//   RandomAmuletAccSlot: _SlotPt → 슬롯 3칸 (ACC_TYPE_00 = 무기, ACC_TYPE_01 = 방어구)
//   AmuletData: _AmuletType 의 레어도 (_Rare 이름 RAREn = 게임 표시 레어도 n+1)

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TalismanPool } from "../src/data/schema.ts";

const COMMIT = "c9e4eb1702037efedcb08836e93f87f4ed008d17";
const BASE = `https://raw.githubusercontent.com/dzxrly/MHWS-in-json/${COMMIT}/MHWS-in-json/natives/STM/GameDesign/Common/Equip/`;
// SkillData: 스킬 레벨별 수치 (대미지 계산용, scripts/skill-params.ts)
const FILES = ["RandomAmuletPtTable", "RandomAmuletLotSkillTable", "RandomAmuletAccSlot", "AmuletData", "SkillData"] as const;
const DIR = join(import.meta.dirname, "..", "data", "raw", "amulet");

export async function fetchTalismanPool(): Promise<void> {
  await mkdir(DIR, { recursive: true });
  for (const f of FILES) {
    const res = await fetch(`${BASE}${f}.user.3.json`);
    if (!res.ok) throw new Error(`${f}: HTTP ${res.status}`);
    await writeFile(join(DIR, `${f}.json`), await res.text());
    console.log(`  게임 데이터 표 ${f}`);
  }
}

type Row = Record<string, unknown>;

export async function rows(file: (typeof FILES)[number]): Promise<Row[]> {
  const raw = JSON.parse(await readFile(join(DIR, `${file}.json`), "utf8")) as Record<string, { _Values: Record<string, Row>[] }>[];
  const top = raw[0];
  const key = Object.keys(top)[0];
  return top[key]._Values.map((v) => Object.values(v)[0]);
}

/** "[123] NAME" → { value: 123, name: "NAME" } */
export function enumField(v: unknown): { value: number; name: string } {
  const m = /^\[(-?\d+)\]\s*(\S+)$/.exec(String(v));
  if (!m) throw new Error(`열거형 값 형식이 다름: ${String(v)}`);
  return { value: Number(m[1]), name: m[2] };
}

/** skillByGameId: MHDB gameId → 앱 스킬 id */
export async function buildTalismanPool(skillByGameId: Map<number, number>): Promise<{ pool: TalismanPool; warnings: string[] }> {
  const warnings: string[] = [];
  const rarityByType = new Map<string, number>();
  for (const a of await rows("AmuletData")) {
    const type = enumField(a._AmuletType).name;
    const rare = /^RARE(\d+)$/.exec(enumField(a._Rare).name);
    if (rare) rarityByType.set(type, Number(rare[1]) + 1);
  }

  const groups = new Map<number, { skillId: number; level: number }[]>();
  for (const r of await rows("RandomAmuletLotSkillTable")) {
    const skill = enumField(r._SkillType);
    const skillId = skillByGameId.get(skill.value);
    if (skillId === undefined) {
      warnings.push(`생성표 스킬 ${skill.name}(${skill.value}) 가 MHDB 에 없음`);
      continue;
    }
    const pt = Number(r._SkillPt);
    groups.set(pt, [...(groups.get(pt) ?? []), { skillId, level: Number(r._SkillLv) }]);
  }

  const slotPatterns = new Map<number, { kind: "weapon" | "armor"; size: number }[]>();
  for (const r of await rows("RandomAmuletAccSlot")) {
    const slots: { kind: "weapon" | "armor"; size: number }[] = [];
    for (const i of ["01", "02", "03"]) {
      const lv = /^Lv(\d)$/.exec(enumField(r[`_SlotLevel${i}`]).name);
      if (!lv) continue;
      const type = enumField(r[`_SlotType${i}`]).name;
      slots.push({ kind: type === "ACC_TYPE_00" ? "weapon" : "armor", size: Number(lv[1]) });
    }
    // 앱의 슬롯 순서: 무기 슬롯 먼저, 그다음 큰 것부터 (내보내기 파일과 같음)
    slots.sort((a, b) => (a.kind === b.kind ? b.size - a.size : a.kind === "weapon" ? -1 : 1));
    slotPatterns.set(Number(r._SlotPt), slots);
  }

  const templates: TalismanPool["templates"] = [];
  const skippedTypes = new Set<string>();
  for (const r of await rows("RandomAmuletPtTable")) {
    const type = enumField(r._AmuletType).name;
    const rarity = rarityByType.get(type);
    if (rarity === undefined) {
      skippedTypes.add(type);
      continue;
    }
    const slots = slotPatterns.get(Number(r._SlotPt));
    if (!slots) throw new Error(`슬롯 모양 ${String(r._SlotPt)} 없음`);
    const g = [r._SkillPt_01, r._SkillPt_02, r._SkillPt_03].map(Number);
    for (const id of g) if (id !== 0 && !groups.has(id)) throw new Error(`스킬 묶음 ${id} 없음`);
    templates.push({ rarity, groups: g, slots });
  }
  for (const t of skippedTypes) warnings.push(`호석 종류 ${t}: 레어도를 몰라 뺌`);

  return {
    pool: {
      source: `MHWS-in-json ${COMMIT.slice(0, 7)}`,
      groups: [...groups].sort((a, b) => a[0] - b[0]).map(([id, skills]) => ({ id, skills })),
      templates,
    },
    warnings,
  };
}

if (import.meta.main) {
  await fetchTalismanPool();
}
