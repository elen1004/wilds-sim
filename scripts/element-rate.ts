// 무기종별 "모션값 1당 속성 배율" (src/core/damage.ts 의 ELEMENT_PER_MOTION) 다시 계산하기.
// 게임 데이터 추출본 MHWS-in-json 의 기술별 공격 데이터(WpNN_Attack.rcol 등)에서
//   _Attack = 모션값, _StatusAttrRate = 그 기술의 속성 배율 (랜스 찌르기 = 1.2, 수련장 로그와 일치)
// 을 모아, 무기종마다 Σ속성 배율 ÷ Σ모션값 × 100 을 구한다. 모든 기술 단순 합이라 실제 사용 빈도는 반영하지 않는다.
// 쓰는 법 (저장소가 커서 필요한 폴더만 받음):
//   git clone --filter=blob:none --no-checkout --depth 1 https://github.com/dzxrly/MHWS-in-json.git /tmp/mhws
//   cd /tmp/mhws && git checkout HEAD -- natives/STM/GameDesign/Player/ActionData
//   node scripts/element-rate.ts /tmp/mhws

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

// 게임 무기 번호 → 앱 무기종 (활·보우건 Wp11~13 은 화살·탄 구조가 달라 아직 안 셈)
const KINDS: [string, string][] = [
  ["00", "great-sword"], ["01", "sword-shield"], ["02", "dual-blades"], ["03", "long-sword"], ["04", "hammer"],
  ["05", "hunting-horn"], ["06", "lance"], ["07", "gunlance"], ["08", "switch-axe"], ["09", "charge-blade"], ["10", "insect-glaive"],
];

type Attack = { _Attack: number; _StatusAttrRate: number; _UseStatusAttrPower: boolean };

function collect(o: unknown, out: Attack[]): void {
  if (Array.isArray(o)) for (const v of o) collect(v, out);
  else if (o && typeof o === "object") {
    const r = o as Record<string, unknown>;
    if ("_Attack" in r && "_StatusAttrRate" in r) out.push(r as unknown as Attack);
    for (const v of Object.values(r)) collect(v, out);
  }
}

const root = process.argv[2];
if (!root) throw new Error("MHWS-in-json 경로를 주세요");
const base = join(root, "natives/STM/GameDesign/Player/ActionData");
for (const [wp, kind] of KINDS) {
  const dir = join(base, `Wp${wp}/Collision/Collider`);
  if (!existsSync(dir)) throw new Error(`${dir} 없음`);
  const attacks: Attack[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".rcol.38.json") || f.includes("PhysicalAttack")) continue;
    collect(JSON.parse(readFileSync(join(dir, f), "utf8")), attacks);
  }
  const used = attacks.filter((a) => a._Attack > 0 && a._UseStatusAttrPower);
  const mv = used.reduce((s, a) => s + a._Attack, 0);
  const rate = used.reduce((s, a) => s + a._StatusAttrRate, 0);
  console.log(`  "${kind}": ${((rate / mv) * 100).toFixed(2)}, // 기술 ${used.length}개`);
}
