// public/data/wilds-data.json 검사. 호석 내보내기 파일을 주면 스킬 매칭도 검사한다.
//   npm run data:check
//   npm run data:check -- "C:\...\reframework\data\WildsSim\talismans.json"

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ARMOR_PARTS } from "../src/data/schema.ts";
import type { GameData, SkillKind, SkillLevel } from "../src/data/schema.ts";
import { importTalismanExport, talismanKey } from "../src/data/talismans.ts";
import { makePoolIndex, possibleRarities } from "../src/core/talismanPool.ts";
import { canTranscend, TRANSCEND_CAP, transcendSlots } from "../src/data/transcend.ts";

/** 사용자가 알려준 한계돌파 예시 + 규칙에서 바로 나오는 경우 */
export function checkTranscendRule(): string[] {
  const cases: [number, number[], number[] | null][] = [
    [6, [2, 1, 1], [3, 2, 1]], // 사용자 예시
    [6, [3, 2], [3, 3]], // 실측: 미츠네헬름β
    [6, [3], [3, 1]], // 실측: 미츠네암β (3인 자리의 +1은 사라짐)
    [6, [3, 2, 1], [3, 3, 1]], // 실측: 미츠네코일β
    [6, [2, 1], [3, 2]], // 실측: 미츠네코일α
    [6, [2, 2, 1], [3, 3, 1]], // 실측: 호벽수헬름β
    [5, [2, 1], [3, 2, 1]],
    [5, [], [1, 1, 1]],
    [6, [], [1, 1]],
    [6, [1], [2, 1]],
    [5, [1, 1, 1], [2, 2, 2]], // 실측: 블로섬커프스α (빌드 2)
    [7, [2, 1], null],
    [8, [3], null],
  ];
  const errors: string[] = [];
  for (const [rarity, slots, want] of cases) {
    const got = transcendSlots(rarity, slots);
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      errors.push(`한계돌파 규칙: R${rarity} [${slots}] → ${JSON.stringify(got)} (기대 ${JSON.stringify(want)})`);
    }
  }
  return errors;
}

const DATA_FILE = join(import.meta.dirname, "..", "public", "data", "wilds-data.json");

export function checkGameData(data: GameData): string[] {
  const errors: string[] = [];
  const skill = new Map(data.skills.map((s) => [s.id, s]));

  for (const [name, list] of Object.entries({
    skills: data.skills, armor: data.armor, armorSets: data.armorSets,
    decorations: data.decorations, charms: data.charms, weapons: data.weapons,
  })) {
    const seen = new Set<number>();
    for (const item of list) {
      if (seen.has(item.id)) errors.push(`${name}: 중복 id ${item.id}`);
      seen.add(item.id);
    }
    if (list.length === 0) errors.push(`${name}: 비어 있음`);
  }

  const checkSkills = (where: string, levels: SkillLevel[], kinds: SkillKind[]) => {
    for (const l of levels) {
      const s = skill.get(l.skillId);
      if (!s) errors.push(`${where}: 없는 스킬 ${l.skillId}`);
      else {
        if (!kinds.includes(s.kind)) errors.push(`${where}: ${s.name.ko} 는 ${s.kind} 스킬 (기대: ${kinds.join("/")})`);
        if (l.level < 1 || l.level > s.maxLevel) errors.push(`${where}: ${s.name.ko} Lv${l.level} > 최대 ${s.maxLevel}`);
      }
    }
  };
  const checkSlots = (where: string, slots: number[]) => {
    if (slots.some((n) => n < 1 || n > 3)) errors.push(`${where}: 슬롯 크기 ${slots.join(",")}`);
  };

  const sets = new Map(data.armorSets.map((s) => [s.id, s]));
  for (const a of data.armor) {
    const where = `방어구 ${a.name.ko}`;
    if (!ARMOR_PARTS.includes(a.part)) errors.push(`${where}: 부위 ${a.part}`);
    const set = sets.get(a.setId);
    if (!set) errors.push(`${where}: 없는 세트 ${a.setId}`);
    else if (!set.pieceIds.includes(a.id)) errors.push(`${where}: 세트 ${set.name.ko} 목록에 없음`);
    checkSkills(where, a.skills, ["armor"]);
    checkSlots(where, a.slots);
    // 부위별 시리즈·그룹 스킬: 발동 조건(세트의 setBonus/groupBonus)이 있어야 한다
    for (const id of a.bonusSkills) {
      const k = skill.get(id)?.kind;
      if (k !== "set" && k !== "group") errors.push(`${where}: 시리즈·그룹 스킬이 아님 ${id}`);
      else if (!data.armorSets.some((s) => s.setBonus?.skillId === id || s.groupBonus?.skillId === id)) {
        errors.push(`${where}: ${skill.get(id)!.name.ko} 의 발동 조건 없음`);
      }
    }
    // 세트와 다른 부위는 고그 방어구뿐이어야 한다 (늘어나면 게임에서 확인 필요)
    if (set) {
      const fromSet = [set.setBonus?.skillId, set.groupBonus?.skillId].filter((x) => x != null).sort().join();
      if ([...a.bonusSkills].sort().join() !== fromSet && !a.name.ko.startsWith("고그")) {
        errors.push(`${where}: 부위 시리즈·그룹 스킬이 세트와 다름 (게임에서 확인 필요)`);
      }
    }
    if (canTranscend(a.rarity) !== (a.transcendSlots !== null)) errors.push(`${where}: 한계돌파 슬롯 누락/과다`);
    if (a.transcendSlots) {
      checkSlots(`${where} (한계돌파)`, a.transcendSlots);
      if (a.transcendSlots.some((n, i) => n > (TRANSCEND_CAP[i] ?? 0))) {
        errors.push(`${where}: 한계돌파 슬롯이 최대 3 초과 ${a.transcendSlots}`);
      }
      const before = a.slots.reduce((s, n) => s + n, 0);
      const after = a.transcendSlots.reduce((s, n) => s + n, 0);
      if (after < before) errors.push(`${where}: 한계돌파 후 슬롯이 줄어듦 ${a.slots} → ${a.transcendSlots}`);
    }
  }
  const armorIds = new Set(data.armor.map((a) => a.id));
  for (const s of data.armorSets) {
    for (const id of s.pieceIds) if (!armorIds.has(id)) errors.push(`세트 ${s.name.ko}: 없는 방어구 ${id}`);
    for (const [bonus, kind] of [[s.setBonus, "set"], [s.groupBonus, "group"]] as const) {
      if (!bonus) continue;
      const b = skill.get(bonus.skillId);
      if (!b || b.kind !== kind) errors.push(`세트 ${s.name.ko}: ${kind} 보너스 스킬 ${bonus.skillId} 이상`);
      if (bonus.thresholds.length === 0) errors.push(`세트 ${s.name.ko}: ${kind} 보너스 단계 없음`);
    }
  }
  for (const d of data.decorations) {
    checkSkills(`장식주 ${d.name.ko}`, d.skills, [d.kind]);
    checkSlots(`장식주 ${d.name.ko}`, [d.slot]);
  }
  for (const c of data.charms) checkSkills(`호석 ${c.name.ko}`, c.skills, ["armor", "weapon"]);
  for (const w of data.weapons) {
    checkSkills(`무기 ${w.name.ko}`, w.skills, ["weapon"]);
    checkSlots(`무기 ${w.name.ko}`, w.slots);
    if (!w.artianR8 && !(w.attack > 0)) errors.push(`무기 ${w.name.ko}: 공격력 ${w.attack}`);
  }
  // 고마 아티아: 14무기종 × 기본형 3개, 모두 ③③③
  const gogma = data.weapons.filter((w) => w.gogmaArtian);
  if (gogma.length !== 42) errors.push(`고마 아티아 무기 ${gogma.length}개 (42개 예상)`);
  if (new Set(gogma.map((w) => w.kind)).size !== 14) errors.push("고마 아티아 무기종이 14개가 아님");
  for (const w of gogma) if (w.slots.join() !== "3,3,3") errors.push(`고마 아티아 ${w.name.ko}: 슬롯 ${w.slots}`);
  const artian = data.weapons.filter((w) => w.artianR8);
  if (artian.length !== 14 || new Set(artian.map((w) => w.kind)).size !== 14) errors.push(`R8 아티아 대표 무기 ${artian.length}개 (14개 예상)`);
  if (new Set(data.weapons.map((w) => w.id)).size !== data.weapons.length) errors.push("무기 id 중복");
  for (const part of ARMOR_PARTS) {
    if (!data.armor.some((a) => a.part === part && a.rank === "high")) errors.push(`상위 ${part} 방어구 없음`);
  }
  // 감정 호석 생성표: R5~R8 틀이 모두 있고, 묶음·스킬이 맞다
  const pool = data.talismanPool;
  if (!pool) errors.push("감정 호석 생성표 없음");
  else {
    const rarities = [...new Set(pool.templates.map((t) => t.rarity))].sort().join();
    if (rarities !== "5,6,7,8") errors.push(`감정 호석 생성표 레어도 ${rarities} (5~8 예상)`);
    const groupIds = new Set(pool.groups.map((g) => g.id));
    for (const t of pool.templates) for (const g of t.groups) if (g !== 0 && !groupIds.has(g)) errors.push(`호석 틀의 묶음 ${g} 없음`);
    for (const g of pool.groups) checkSkills(`호석 생성표 묶음 ${g.id}`, g.skills, ["armor", "weapon"]);
  }
  // 대미지용 스킬 수치: 레벨 수가 맞고, 대표 값이 알려진 값과 같다
  for (const s of data.skills) {
    if (s.params && s.kind !== "set" && s.kind !== "group" && s.params.values.length !== s.maxLevel) {
      errors.push(`스킬 수치 ${s.name.ko}: 레벨 ${s.params.values.length}개 (최대 Lv${s.maxLevel})`);
    }
  }
  const lv = (ko: string, level: number) => data.skills.find((s) => s.name.ko === ko)?.params?.values[level - 1]?.join();
  if (lv("공격", 5) !== "104,9,0,0") errors.push(`스킬 수치 공격 Lv5 = ${lv("공격", 5)} (104,9 예상)`);
  if (lv("간파", 5) !== "20,0,0,0") errors.push(`스킬 수치 간파 Lv5 = ${lv("간파", 5)}`);
  if (lv("슈퍼회심", 5) !== "140,0,0,0") errors.push(`스킬 수치 슈퍼회심 Lv5 = ${lv("슈퍼회심", 5)}`);
  return errors;
}

async function main(): Promise<void> {
  const data = JSON.parse(await readFile(DATA_FILE, "utf8")) as GameData;
  console.log(`데이터: MHDB ${data.meta.sourceVersion}, 게임 ${data.meta.gameVersion}, 빌드 ${data.meta.builtAt}`);
  const errors = [...checkTranscendRule(), ...checkGameData(data)];
  if (errors.length) {
    console.error(`오류 ${errors.length}건:`);
    for (const e of errors.slice(0, 50)) console.error("  " + e);
  } else {
    console.log("데이터 검사 통과");
  }

  const exportPath = process.argv[2];
  if (exportPath) {
    const raw = JSON.parse(await readFile(exportPath, "utf8"));
    const result = importTalismanExport(raw, data.skills);
    const unique = new Set(result.talismans.map(talismanKey)).size;
    const byRarity = [8, 7, 6, 5].map((r) => `R${r} ${result.talismans.filter((t) => t.rarity === r).length}`).join(" / ");
    console.log(
      `호석 가져오기: 감정 호석 ${result.talismans.length}개 (${byRarity}), 서로 다른 조합 ${unique}개, ` +
        `제작 호석 ${result.craftedCount}개, 매칭된 게임 스킬 ${result.skillMap.size}종`,
    );
    const errs = result.problems.filter((p) => p.severity === "error");
    const warns = result.problems.filter((p) => p.severity === "warning");
    console.log(`  문제: 오류 ${errs.length}건, 경고 ${warns.length}건`);
    for (const p of [...errs, ...warns].slice(0, 20)) console.log(`  [${p.severity}] 상자 ${p.box + 1}: ${p.message}`);
    if (errs.length) errors.push(...errs.map((p) => p.message));
    // 실제 호석이 모두 생성표에 있는 조합인지 (생성표 해석 확인)
    const px = makePoolIndex(data.talismanPool);
    const off = result.talismans.filter((t) => !possibleRarities(px, t).includes(t.rarity));
    console.log(`  감정 호석 생성표 대조: ${result.talismans.length - off.length}/${result.talismans.length} 개 일치`);
    for (const t of off.slice(0, 10)) console.log(`  [생성표에 없음] R${t.rarity} ${JSON.stringify(t.skills)} ${JSON.stringify(t.slots)}`);
  }

  if (errors.length) process.exitCode = 1;
}

if (import.meta.main) {
  await main();
}
