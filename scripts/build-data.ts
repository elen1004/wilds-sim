// data/raw/ 의 MHDB 원본 + data/overrides.json → public/data/wilds-data.json
//   npm run data:build

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ArmorPart, ArmorPiece, ArmorSet, CraftedCharm, Decoration, GameData, Loc,
  PieceBonus, Skill, SkillKind, SkillLevel, Weapon, WeaponKind, WeaponSpecial,
} from "../src/data/schema.ts";
import { WEAPON_KIND_KO, WEAPON_KINDS } from "../src/data/schema.ts";
import { transcendSlots } from "../src/data/transcend.ts";
import { buildSkillParams } from "./skill-params.ts";
import { buildTalismanPool } from "./talisman-pool.ts";

const ROOT = join(import.meta.dirname, "..");
const RAW_DIR = join(ROOT, "data", "raw");
export const OUT_FILE = join(ROOT, "public", "data", "wilds-data.json");

// ---- MHDB 원본에서 쓰는 필드만 ----
type RawRank = { id: number; level: number; name: string | null; description: string; setPiecesRequired: number | null };
type RawSkill = { id: number; name: string; kind: SkillKind; ranks: RawRank[] };
type RawSkillRef = { skill: { id: number; kind?: SkillKind }; level: number };
type RawArmor = {
  id: number; kind: ArmorPart; name: string; rank: "low" | "high"; rarity: number;
  armorSet: { id: number }; defense: { base: number; max: number };
  resistances: ArmorPiece["resistances"]; slots: number[]; skills: RawSkillRef[];
};
type RawBonus = { skill: { id: number }; ranks: { pieces: number; skill: { level: number } }[] } | null;
type RawSet = { id: number; gameId: number; name: string; pieces: { id: number }[]; bonus: RawBonus; groupBonus: RawBonus };
type RawDeco = { id: number; name: string; kind: "weapon" | "armor"; slot: number; rarity: number; skills: RawSkillRef[] };
type RawCharm = { id: number; random?: boolean; ranks: { id: number; name: string; level: number; rarity: number; skills: RawSkillRef[] }[] };
type RawSpecial = { kind: "element" | "status"; element?: string; status?: string; damage: { raw: number }; hidden: boolean };
type RawWeapon = {
  id: number; gameId: number; kind: WeaponKind; name: string; rarity: number; damage: { raw: number; display: number };
  affinity: number; defenseBonus: number; specials: RawSpecial[]; sharpness?: Weapon["sharpness"];
  handicraft?: number[]; slots: number[]; skills: RawSkillRef[];
  [key: string]: unknown;
};

type Overrides = {
  gameVersion: string;
  patch: Partial<Record<keyof Tables, Record<string, Record<string, unknown>>>>;
  add: Partial<Record<keyof Tables, unknown[]>>;
  remove: Partial<Record<keyof Tables, number[]>>;
};
type Tables = Pick<GameData, "skills" | "armor" | "armorSets" | "decorations" | "charms" | "weapons">;

const WEAPON_EXTRA_KEYS = [
  "phial", "shell", "shellLevel", "coatings", "ammo", "specialAmmo",
  "kinsectLevel", "melody", "echoBubble", "echoWave", "elderseal",
];

async function readRaw<T>(locale: "ko" | "en", file: string): Promise<T[]> {
  return JSON.parse(await readFile(join(RAW_DIR, locale, file), "utf8")) as T[];
}

/** 같은 id의 영어 이름을 붙이기 위한 표 */
function byId<T extends { id: number }>(list: T[]): Map<number, T> {
  return new Map(list.map((x) => [x.id, x]));
}

function loc(ko: string, en: string | undefined): Loc {
  return { ko, en: en ?? ko };
}

function skillLevels(refs: RawSkillRef[], keep?: (ref: RawSkillRef) => boolean): SkillLevel[] {
  return refs.filter((r) => !keep || keep(r)).map((r) => ({ skillId: r.skill.id, level: r.level }));
}

const descSlots = (slots: number[]) => [...slots].sort((a, b) => b - a);

function pieceBonus(raw: RawBonus): PieceBonus | null {
  if (!raw) return null;
  return {
    skillId: raw.skill.id,
    thresholds: raw.ranks
      .map((r) => ({ pieces: r.pieces, level: r.skill.level }))
      .sort((a, b) => a.pieces - b.pieces),
  };
}

export async function buildTables(): Promise<Tables> {
  const [skillsKo, skillsEn] = [await readRaw<RawSkill>("ko", "skills.json"), await readRaw<RawSkill>("en", "skills.json")];
  const enSkill = byId(skillsEn);
  const enRank = new Map(skillsEn.flatMap((s) => s.ranks.map((r) => [r.id, r] as const)));
  const skills: Skill[] = skillsKo.map((s) => ({
    id: s.id,
    name: loc(s.name, enSkill.get(s.id)?.name),
    kind: s.kind,
    maxLevel: Math.max(...s.ranks.map((r) => r.level)),
    ranks: s.ranks.map((r) => ({
      level: r.level,
      name: r.name ? loc(r.name, enRank.get(r.id)?.name ?? undefined) : null,
      description: loc(r.description, enRank.get(r.id)?.description),
    })),
  }));

  const armorKo = await readRaw<RawArmor>("ko", "armor.json");
  const enArmor = byId(await readRaw<RawArmor>("en", "armor.json"));
  const armor: ArmorPiece[] = armorKo.map((a) => ({
    id: a.id,
    setId: a.armorSet.id,
    part: a.kind,
    name: loc(a.name, enArmor.get(a.id)?.name),
    rank: a.rank,
    rarity: a.rarity,
    defense: a.defense,
    resistances: a.resistances,
    slots: descSlots(a.slots),
    transcendSlots: transcendSlots(a.rarity, a.slots),
    skills: skillLevels(a.skills, (r) => r.skill.kind === "armor"),
    bonusSkills: [...new Set(a.skills.filter((r) => r.skill.kind === "set" || r.skill.kind === "group").map((r) => r.skill.id))],
  }));

  const setsKo = await readRaw<RawSet>("ko", "armor_sets.json");
  const enSet = byId(await readRaw<RawSet>("en", "armor_sets.json"));
  const armorSets: ArmorSet[] = setsKo.map((s) => ({
    id: s.id,
    gameId: s.gameId,
    name: loc(s.name, enSet.get(s.id)?.name),
    pieceIds: s.pieces.map((p) => p.id),
    setBonus: pieceBonus(s.bonus),
    groupBonus: pieceBonus(s.groupBonus),
  }));

  const decoKo = await readRaw<RawDeco>("ko", "decorations.json");
  const enDeco = byId(await readRaw<RawDeco>("en", "decorations.json"));
  const decorations: Decoration[] = decoKo.map((d) => ({
    id: d.id,
    name: loc(d.name, enDeco.get(d.id)?.name),
    kind: d.kind,
    slot: d.slot,
    rarity: d.rarity,
    skills: skillLevels(d.skills),
  }));

  const charmsKo = await readRaw<RawCharm>("ko", "charms.json");
  const enCharmRank = new Map(
    (await readRaw<RawCharm>("en", "charms.json")).flatMap((c) => c.ranks.map((r) => [r.id, r] as const)),
  );
  // random=true 는 감정 호석 자리표시(미지의/비화의/번영의/전승의 호석) → 제외
  const charms: CraftedCharm[] = charmsKo
    .filter((c) => !c.random)
    .flatMap((c) =>
      c.ranks.map((r) => ({
        id: r.id,
        charmId: c.id,
        name: loc(r.name, enCharmRank.get(r.id)?.name),
        level: r.level,
        rarity: r.rarity,
        skills: skillLevels(r.skills),
      })),
    );

  const weaponsKo = await readRaw<RawWeapon>("ko", "weapons.json");
  const enWeapon = byId(await readRaw<RawWeapon>("en", "weapons.json"));
  const weapons: Weapon[] = weaponsKo.map((w) => {
    const extra: Record<string, unknown> = {};
    for (const key of WEAPON_EXTRA_KEYS) if (w[key] != null) extra[key] = w[key];
    const specials: WeaponSpecial[] = w.specials.map((s) => ({
      kind: s.kind,
      type: (s.element ?? s.status ?? "unknown") as string,
      value: s.damage.raw,
      hidden: s.hidden,
    }));
    return {
      id: w.id,
      gameId: w.gameId,
      kind: w.kind,
      name: loc(w.name, enWeapon.get(w.id)?.name),
      rarity: w.rarity,
      attack: w.damage.raw,
      attackDisplay: w.damage.display,
      affinity: w.affinity,
      defenseBonus: w.defenseBonus,
      specials,
      sharpness: w.sharpness ?? null,
      handicraft: w.handicraft ?? [],
      slots: descSlots(w.slots),
      skills: skillLevels(w.skills),
      gogmaArtian: false,
      artianR8: false,
      extra,
    };
  });

  // 고마 아티아 무기: MHDB 에는 무기종마다 같은 이름의 기본형이 3개(공격·회심 배분만 다름) 있고 스킬이 없다.
  // 실제 무기에는 시리즈·그룹 스킬이 하나씩 무작위로 붙는다 (빌더에서 입력).
  const sameName = new Map<string, number>();
  for (const w of weapons) sameName.set(`${w.kind}|${w.name.ko}`, (sameName.get(`${w.kind}|${w.name.ko}`) ?? 0) + 1);
  for (const w of weapons) {
    w.gogmaArtian = w.rarity === 8 && w.skills.length === 0 && (sameName.get(`${w.kind}|${w.name.ko}`) ?? 0) > 1;
  }

  weapons.push(...artianR8Weapons());

  return { skills, armor, armorSets, decorations, charms, weapons };
}

/** MHDB 에 없는 R8 아티아 무기를 무기종마다 하나씩 만든다. 공격력 등은 프로필에서 입력하므로 0. */
export const ARTIAN_R8_BASE_ID = 90000;
function artianR8Weapons(): Weapon[] {
  return WEAPON_KINDS.map((kind, i) => ({
    id: ARTIAN_R8_BASE_ID + i + 1,
    gameId: -1,
    kind,
    name: { ko: `아티아 ${WEAPON_KIND_KO[kind]} (R8)`, en: `Artian ${kind} (R8)` },
    rarity: 8,
    attack: 0,
    attackDisplay: 0,
    affinity: 0,
    defenseBonus: 0,
    specials: [],
    sharpness: null,
    handicraft: [],
    slots: [3, 3, 3],
    skills: [],
    gogmaArtian: false,
    artianR8: true,
    extra: { appMade: true },
  }));
}

/** overrides.json 적용. 적용한 항목 수를 돌려준다. */
export function applyOverrides(tables: Tables, ov: Overrides): number {
  let count = 0;
  const all = tables as unknown as Record<keyof Tables, { id: number }[]>;
  for (const key of Object.keys(tables) as (keyof Tables)[]) {
    const remove = new Set(ov.remove[key] ?? []);
    if (remove.size) {
      const before = all[key].length;
      all[key] = all[key].filter((x) => !remove.has(x.id));
      count += before - all[key].length;
    }
    const current = all[key];
    for (const [id, fields] of Object.entries(ov.patch[key] ?? {})) {
      const target = current.find((x) => x.id === Number(id));
      if (!target) throw new Error(`overrides.patch.${key}.${id}: 해당 id가 없음`);
      Object.assign(target, fields);
      count++;
    }
    for (const item of ov.add[key] ?? []) {
      const id = (item as { id: number }).id;
      if (current.some((x) => x.id === id)) throw new Error(`overrides.add.${key}: id ${id} 가 이미 있음`);
      current.push(item as { id: number });
      count++;
    }
  }
  return count;
}

async function main(): Promise<void> {
  const version = JSON.parse(await readFile(join(RAW_DIR, "version.json"), "utf8")) as { version: string };
  const overrides = JSON.parse(await readFile(join(ROOT, "data", "overrides.json"), "utf8")) as Overrides;
  const tables = await buildTables();
  const applied = applyOverrides(tables, overrides);
  const skillsKo = await readRaw<RawSkill & { gameId: number }>("ko", "skills.json");
  const { pool: talismanPool, warnings } = await buildTalismanPool(new Map(skillsKo.map((s) => [s.gameId, s.id])));
  for (const w of warnings) console.warn(`  경고: ${w}`);
  const skillParams = await buildSkillParams(new Map(skillsKo.map((s) => [s.gameId, s.id])));
  for (const w of skillParams.warnings) console.warn(`  경고: ${w}`);
  for (const s of tables.skills) {
    const p = skillParams.params.get(s.id);
    if (p) s.params = p;
  }

  const data: GameData = {
    meta: {
      source: "MHDB (wilds.mhdb.io)",
      sourceVersion: version.version,
      builtAt: new Date().toISOString(),
      gameVersion: overrides.gameVersion,
      overridesApplied: applied,
    },
    ...tables,
    talismanPool,
  };

  await mkdir(join(ROOT, "public", "data"), { recursive: true });
  const text = JSON.stringify(data);
  await writeFile(OUT_FILE, text);
  console.log(
    `wilds-data.json (${(text.length / 1024).toFixed(0)} KB): 스킬 ${data.skills.length}, 방어구 ${data.armor.length}, ` +
      `세트 ${data.armorSets.length}, 장식주 ${data.decorations.length}, 제작 호석 ${data.charms.length}, ` +
      `무기 ${data.weapons.length}, 보정 ${applied}건, 호석 틀 ${talismanPool.templates.length}, 스킬 수치 ${skillParams.params.size}`,
  );
}

if (import.meta.main) {
  await main();
}
