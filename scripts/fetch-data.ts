// MHDB(wilds.mhdb.io)에서 원본 데이터를 받아 data/raw/ 에 저장한다.
// 앱은 실행 중에 MHDB를 부르지 않고, build-data.ts 가 만든 정적 JSON만 쓴다.
//   npm run data:fetch

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fetchTalismanPool } from "./talisman-pool.ts";

const BASE = "https://wilds.mhdb.io";
const LOCALES = ["ko", "en"] as const;
export const ENDPOINTS = ["skills", "armor", "armor/sets", "decorations", "charms", "weapons"] as const;
const RAW_DIR = join(import.meta.dirname, "..", "data", "raw");

export function rawFileName(endpoint: string): string {
  return endpoint.replace("/", "_") + ".json";
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

async function main(): Promise<void> {
  const version = (await getJson(`${BASE}/version`)) as { version: string };
  console.log(`MHDB 데이터 버전: ${version.version}`);

  for (const locale of LOCALES) {
    const dir = join(RAW_DIR, locale);
    await mkdir(dir, { recursive: true });
    for (const endpoint of ENDPOINTS) {
      const data = await getJson(`${BASE}/${locale}/${endpoint}`);
      if (!Array.isArray(data)) throw new Error(`${locale}/${endpoint}: 배열이 아님`);
      await writeFile(join(dir, rawFileName(endpoint)), JSON.stringify(data));
      console.log(`  ${locale}/${endpoint}: ${data.length}개`);
    }
  }

  await fetchTalismanPool();

  await writeFile(
    join(RAW_DIR, "version.json"),
    JSON.stringify({ version: version.version, fetchedAt: new Date().toISOString() }, null, 2),
  );
  console.log(`저장 완료: ${RAW_DIR}`);
}

if (import.meta.main) {
  await main();
}
