// M4 대미지: 빌더의 기대 대미지 패널, 계산 가정(가동률·육질·모션값·예리도) 설정. 설정은 탐색·호석 탭과 같이 쓴다.

import { useMemo, useState } from "react";
import { AFFINITY_IGNORED } from "../core/weaponRules.ts";
import type { BuildSummary, GameIndex } from "../core/build.ts";
import type { Condition, DamageResult, DamageSettings, SharpColor, WeaponStats } from "../core/damage.ts";
import {
  CONDITIONS, DEFAULT_MOTION, MELEE, SHARP_COLORS, SHARP_KO, alwaysOnSettings, damageOfSummary, defaultDamageSettings, elementFocusOf, elementRateOf, displayFactor, sharpDropOf, shellShareOf, uptimeOf, weaponStats,
} from "../core/damage.ts";
import type { Profile } from "../core/profile.ts";
import { usePersistentState } from "./usePersistentState.ts";

export const DAMAGE_KEY = "wildssim.damage.v1";

export function useDamageSettings() {
  const [stored, set] = usePersistentState<DamageSettings>(DAMAGE_KEY, defaultDamageSettings);
  const settings: DamageSettings = { ...defaultDamageSettings(), ...stored };
  return [settings, set] as const;
}

export function readDamageSettings(): DamageSettings {
  try {
    const raw = localStorage.getItem(DAMAGE_KEY);
    return { ...defaultDamageSettings(), ...(raw ? (JSON.parse(raw) as Partial<DamageSettings>) : {}) };
  } catch {
    return defaultDamageSettings();
  }
}

/** 고른 무기(아티아면 이 헌터의 값)로 대미지 계산용 수치. 계산할 수 없으면 그 이유 */
export function resolveWeapon(
  ix: GameIndex,
  weaponId: number | null,
  artianUid: string | undefined,
  profile: Profile,
): { stats: WeaponStats } | { problem: string } {
  const weapon = weaponId !== null ? ix.weapon.get(weaponId) : undefined;
  if (!weapon) return { problem: "무기를 고르면 기대 대미지를 계산해요." };
  if (!MELEE.has(weapon.kind)) return { problem: "활·보우건은 아직 대미지를 계산하지 않아요." };
  const artian = artianUid ? profile.artian.find((a) => a.uid === artianUid) : undefined;
  if (weapon.artianR8 && (!artian || artian.attack === null)) {
    return { problem: "R8 아티아 무기는 나의 장비에서 고른 무기(공격력 입력)여야 대미지를 계산해요." };
  }
  if (artian && artian.attack === null) return { problem: "이 아티아 무기의 공격력을 나의 장비에서 입력해 주세요." };
  return { stats: weaponStats(weapon, artian) };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmt = (x: number, d = 1) => x.toFixed(d);

/** 빌더 오른쪽의 기대 대미지 */
export function DamagePanel({ ix, summary, weapon }: { ix: GameIndex; summary: BuildSummary; weapon: ReturnType<typeof resolveWeapon> }) {
  const [settings, setSettings] = useDamageSettings();
  const result = useMemo(() => ("stats" in weapon ? damageOfSummary(ix, summary, weapon.stats, settings) : null), [ix, summary, weapon, settings]);
  const always = useMemo(
    () => ("stats" in weapon ? { r: damageOfSummary(ix, summary, weapon.stats, alwaysOnSettings(settings)), factor: displayFactor(ix, weapon.stats.kind) } : null),
    [ix, summary, weapon, settings],
  );
  return (
    <section className="panel damage" aria-label="기대 대미지">
      <h2>기대 대미지</h2>
      {"problem" in weapon ? <p className="note">{weapon.problem}</p> : result && <DamageView r={result} w={weapon.stats} />}
      {always && (
        <p className="small muted">
          조건 없이 늘 켜진 값: 공격력 {Math.round(always.r.attack * always.factor)} (실제값 {fmt(always.r.attack)} × {always.factor}) · 회심률 {fmt(always.r.affinity, 0)}% — 게임 장비 화면의 값과 비교해 보세요.
        </p>
      )}
      <DamageSettingsEditor settings={settings} setSettings={setSettings} active={result?.conditions ?? []} kind={"stats" in weapon ? weapon.stats.kind : null} />
    </section>
  );
}

function DamageView({ r, w }: { r: DamageResult; w: WeaponStats }) {
  return (
    <>
      <p className="damage-main">
        1타 <strong>{fmt(r.hit)}</strong>
        <span className="muted small"> (가정한 모션값·육질 기준)</span>
      </p>
      <div className="stats">
        <span>물리 기댓값 {fmt(r.efr)}</span>
        {r.efe > 0 && <span>속성 기댓값 {fmt(r.efe)}</span>}
        <span>공격력 {fmt(r.attack)} <span className="muted">(무기 {w.attack})</span></span>
        <span>회심률 {fmt(r.affinity)}%</span>
        <span>회심 배율 ×{r.critMul}</span>
        {r.element > 0 && <span>속성값 {fmt(r.element)}</span>}
        {r.sharpness && <span>예리도 {SHARP_KO[r.sharpness]}</span>}
      </div>
      {r.shellShare > 0 && (
        <p className="small muted">
          포격 비중 {pct(r.shellShare)}: 칼날 1타 {fmt(r.blade)} · 포격 1발 {fmt(r.shell)}. 포격은 공격력만 타고 회심·슈퍼회심·예리도·육질의 영향을 받지 않아서, 회심 스킬보다 공격력 스킬(역습·공격적인 방어·완전 충전·앙심)이 더 값어치 있게 계산돼요.
        </p>
      )}
      {r.notCounted.length > 0 && <p className="small warn">계산에 넣지 않은 스킬: {r.notCounted.join(", ")} (게임 수치를 확실히 몰라서)</p>}
      <p className="muted small">스킬 수치는 게임 데이터에서 가져왔어요. 공식은 커뮤니티에서 쓰는 기댓값 공식이라 참고치로 봐 주세요.</p>
    </>
  );
}

/** 계산 가정. active: 지금 빌드에서 효과가 있는 조건 (나머지는 "다른 조건" 아래) */
export function DamageSettingsEditor({
  settings,
  setSettings,
  active,
  kind,
}: {
  settings: DamageSettings;
  setSettings: (fn: (s: DamageSettings) => DamageSettings) => void;
  active: Condition[];
  kind: keyof typeof DEFAULT_MOTION | null;
}) {
  const [open, setOpen] = useState(false);
  const edit = (patch: Partial<DamageSettings>) => setSettings((s) => ({ ...defaultDamageSettings(), ...s, ...patch }));
  const setUptime = (c: Condition, v: number) => setSettings((s) => ({ ...defaultDamageSettings(), ...s, uptime: { ...s.uptime, [c]: v } }));
  const slider = (c: (typeof CONDITIONS)[number]) => (
    <label key={c.id} className="uptime">
      <span>{c.label}</span>
      <input type="range" min={0} max={100} step={5} value={Math.round(uptimeOf(settings, c.id, kind) * 100)} onChange={(e) => setUptime(c.id, Number(e.target.value) / 100)} />
      <span className="num">{pct(uptimeOf(settings, c.id, kind))}</span>
    </label>
  );
  const shown = CONDITIONS.filter((c) => active.includes(c.id));
  return (
    <div className="damage-settings">
      {shown.length > 0 && (
        <>
          <h3>조건부 스킬 가동률</h3>
          {shown.map(slider)}
        </>
      )}
      {kind && elementFocusOf(settings, kind) !== 1 && (
        <p className="small muted">
          속성 우선도 ×{elementFocusOf(settings, kind)}: 추천 순서를 정할 때만 속성 대미지를 더 크게 쳐요. 그래서 기대 대미지가 조금 낮은 세팅이 위에 올 수 있어요 (계산 가정에서 1 로 하면 대미지 순).
        </p>
      )}
      {kind && AFFINITY_IGNORED.has(kind) && (
        <p className="small muted">
          추천 순서를 정할 때 스킬로 오르는 회심률은 쳐주지 않아요 (간파·약점 특효·혼신 등). 화면의 기대 대미지에는 실제 회심률이 들어가서, 대미지가 조금 낮은 세팅이 위에 올 수 있어요.
        </p>
      )}
      <button type="button" className="link small" onClick={() => setOpen((o) => !o)}>
        {open ? "계산 가정 접기" : "계산 가정 바꾸기 (속성 우선도·약점 비율·육질·모션값·포격 비중·예리도·부적·식사)"}
      </button>
      {open && (
        <div className="assumptions small">
          {kind && (
            <label className="uptime">
              <span>속성 우선도 (추천할 때 속성 대미지를 몇 배로 칠지. 1 = 대미지 그대로)</span>
              <input type="range" min={1} max={4} step={0.5} value={elementFocusOf(settings, kind)} onChange={(e) => edit({ elementFocus: Number(e.target.value) })} />
              <span className="num">×{elementFocusOf(settings, kind)}</span>
            </label>
          )}
          <label className="uptime">
            <span>약점 부위를 때리는 비율 (약점 특효)</span>
            <input type="range" min={0} max={100} step={5} value={Math.round(settings.weakPoint * 100)} onChange={(e) => edit({ weakPoint: Number(e.target.value) / 100 })} />
            <span className="num">{pct(settings.weakPoint)}</span>
          </label>
          <label className="uptime">
            <span>상처를 때리는 비율</span>
            <input type="range" min={0} max={100} step={5} value={Math.round(settings.wound * 100)} onChange={(e) => edit({ wound: Number(e.target.value) / 100 })} />
            <span className="num">{pct(settings.wound)}</span>
          </label>
          <label className="num-row">
            물리 육질 <input type="number" min={1} max={100} value={settings.rawHitzone} onChange={(e) => edit({ rawHitzone: Number(e.target.value) || 1 })} />
          </label>
          <label className="num-row">
            속성 육질 <input type="number" min={0} max={100} value={settings.elementHitzone} onChange={(e) => edit({ elementHitzone: Number(e.target.value) || 0 })} />
          </label>
          <label className="num-row">
            평균 모션값{" "}
            <input
              type="number"
              min={1}
              max={300}
              placeholder={kind ? String(DEFAULT_MOTION[kind]) : ""}
              value={settings.motion ?? ""}
              onChange={(e) => edit({ motion: e.target.value === "" ? null : Number(e.target.value) || null })}
            />
            <span className="muted"> 비우면 무기종 기본값{kind ? ` (${DEFAULT_MOTION[kind]})` : ""}</span>
          </label>
          <label className="num-row">
            평균 속성 배율{" "}
            <input
              type="number"
              min={0}
              max={5}
              step={0.05}
              placeholder={kind ? elementRateOf({ ...settings, elementRate: null }, kind).toFixed(2) : ""}
              value={settings.elementRate ?? ""}
              onChange={(e) => edit({ elementRate: e.target.value === "" ? null : Number(e.target.value) })}
            />
            <span className="muted"> 비우면 게임 기술 데이터의 "모션값 대비 속성 배율"로 맞춰요 (쌍검처럼 약하게 여러 번 때리는 무기일수록 속성 비중이 커요). 기술 하나를 계산하려면 모션값과 함께 그 기술의 배율(예: 랜스 찌르기 1.2)을 넣으세요</span>
          </label>
          {kind && shellShareOf(defaultDamageSettings(), kind) > 0 && (
            <label className="uptime">
              <span>포격 비중 (전체 대미지 중 포격 몫, 회심 무관)</span>
              <input type="range" min={0} max={100} step={5} value={Math.round(shellShareOf(settings, kind) * 100)} onChange={(e) => edit({ shellShare: Number(e.target.value) / 100 })} />
              <span className="num">{pct(shellShareOf(settings, kind))}</span>
            </label>
          )}
          {kind && MELEE.has(kind) && settings.sharpness === "auto" && (
            <label className="uptime">
              <span>예리도가 한 단계 떨어진 채 때리는 비율 (칼날 연마·명검·달인의 재주가 줄여 줌)</span>
              <input type="range" min={0} max={100} step={5} value={Math.round(sharpDropOf(settings, kind) * 100)} onChange={(e) => edit({ sharpDrop: Number(e.target.value) / 100 })} />
              <span className="num">{pct(sharpDropOf(settings, kind))}</span>
            </label>
          )}
          <label className="num-row">
            예리도{" "}
            <select value={settings.sharpness} onChange={(e) => edit({ sharpness: e.target.value as "auto" | SharpColor })}>
              <option value="auto">자동 (장인 포함 가장 높은 색 유지)</option>
              {[...SHARP_COLORS].reverse().map((c) => (
                <option key={c} value={c}>
                  {SHARP_KO[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="num-row">
            힘의 부적 공격력 <input type="number" min={0} max={50} value={settings.charmAttack} onChange={(e) => edit({ charmAttack: Number(e.target.value) || 0 })} />
            <span className="muted"> 가지고 있으면 항상 +6 (없으면 0)</span>
          </label>
          <label className="num-row">
            식사 공격력 <input type="number" min={0} max={50} value={settings.mealAttack} onChange={(e) => edit({ mealAttack: Number(e.target.value) || 0 })} />
            <span className="muted"> 식사 효과 (수련장 실측 +5, 안 먹으면 0)</span>
          </label>
          <label className="num-row">
            괴력의 씨앗 공격력 <input type="number" min={0} max={50} value={settings.seedAttack ?? 10} onChange={(e) => edit({ seedAttack: Number(e.target.value) || 0 })} />
            <span className="muted"> 암기소의 힘과 겹쳐 큰 쪽만 남음 → 암기소의 힘은 이 값을 뺀 만큼만 계산 (안 먹으면 0)</span>
          </label>
          <h3>다른 조건</h3>
          {CONDITIONS.filter((c) => !active.includes(c.id)).map(slider)}
          <button type="button" className="ghost" onClick={() => setSettings(() => defaultDamageSettings())}>
            기본값으로
          </button>
        </div>
      )}
    </div>
  );
}
