// 동기화 파일(wilds-sim-sync.json)에서 저장한 세팅을 꺼내 equip-plan.ts·equip-guide.ts 가 읽는 파일 두 개로 바꾼다.
// 사용자가 세팅 파일을 따로 내보내지 않아도 된다.
//
//   node scripts/sync-builds.ts <wilds-sim-sync.json> <출력 폴더> "세팅 이름" [...]
//   → <출력 폴더>/builds.json, <출력 폴더>/artian.json (talismans.json 자리에 넘김)
// 개인 파일이라 저장소에 올리지 않는다.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeIndex, summarize } from "../src/core/build.ts";
import type { ExportedBuild } from "../src/core/buildExport.ts";
import { buildsToFile, describeBuild, sheetToText } from "../src/core/buildExport.ts";
import { fromSyncFile } from "../src/core/sync.ts";

const [syncPath, outDir, ...names] = process.argv.slice(2);
if (!syncPath || !outDir || !names.length) {
  console.error('node scripts/sync-builds.ts <wilds-sim-sync.json> <출력 폴더> "세팅 이름" [...]');
  process.exit(1);
}
const sync = fromSyncFile(readFileSync(syncPath, "utf8"));
const ix = makeIndex(JSON.parse(readFileSync(new URL("../public/data/wilds-data.json", import.meta.url), "utf8")));
const picked = names.map((n) => {
  const found = sync.saved.filter((s) => s.name === n);
  if (found.length !== 1) throw new Error(`세팅 "${n}" 이 ${found.length}개`);
  return found[0];
});
const profile = sync.profiles.find((p) => p.id === picked[0].profileId);
if (!profile || picked.some((s) => s.profileId !== profile.id)) throw new Error("세팅들이 같은 프로필에 있어야 함");

const builds: ExportedBuild[] = picked.map((s) => {
  // 화면(Builder.tsx applyProfile)과 같게 프로필 값을 반영
  const b = structuredClone(s.build);
  const a = b.artianUid ? profile.artian.find((x) => x.uid === b.artianUid) : undefined;
  if (b.artianUid && !a) console.error(`확인(${s.name}): 고른 아티아 무기가 프로필에 없음`);
  if (a) {
    b.weaponId = a.weaponId;
    b.weaponBonus = { set: a.setSkill, group: a.groupSkill };
  }
  for (const eq of Object.values(b.armor)) if (eq) eq.transcended = profile.transcended.includes(eq.pieceId);
  const sheet = describeBuild(b, ix, profile, null, summarize(b, ix));
  console.log(sheetToText(s.name, sheet));
  return { name: s.name, favorite: s.favorite, sheet, build: b };
});
const ko = (id: number | null) => ({ nameKo: id === null ? null : (ix.skill.get(id)?.name.ko ?? null) });
const artian = profile.artian.map((a) => ({
  box: a.box,
  attack: a.attack,
  affinity: a.affinity,
  element: a.element?.type ?? null,
  elementValue: a.element ? a.element.value / 10 : null,
  skills: [ko(a.setSkill), ko(a.groupSkill)],
}));
writeFileSync(join(outDir, "builds.json"), buildsToFile(profile.name, builds));
writeFileSync(join(outDir, "artian.json"), JSON.stringify({ artian }));
