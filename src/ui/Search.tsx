// M3 탐색 화면: 원하는 스킬을 고르면 이 헌터의 장비(보유 호석·한계돌파·아티아 무기)로 맞출 수 있는 조합을 찾는다.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Build, GameIndex } from "../core/build.ts";
import { PART_LABEL, emptyBuild, summarize } from "../core/build.ts";
import type { Profile } from "../core/profile.ts";
import type { ExtraSkill, Requirement, SearchHit, SearchOutput, TradeoffPoint } from "../core/search.ts";
import type { ResKey } from "../core/resist.ts";
import { RES_KEYS, RES_KO, resistOfSummary } from "../core/resist.ts";
import type { ArmorPart, WeaponKind } from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import { damageOfSummary } from "../core/damage.ts";
import { BUILD_KEY, WEAPON_KIND_KEY, applyProfile } from "./Builder.tsx";
import { DamageSettingsEditor, resolveWeapon, useDamageSettings } from "./Damage.tsx";
import type { PickerItem } from "./Picker.tsx";
import { Picker } from "./Picker.tsx";
import { getSearchClient } from "./searchClient.ts";
import type { WeaponRanking } from "../core/weaponRank.ts";
import { WEAPON_KIND_LABEL } from "./labels.ts";
import { weaponRule } from "../core/weaponRules.ts";
import { WeaponRankView } from "./WeaponRank.tsx";
import { useSavedBuilds } from "./SavedBuilds.tsx";
import { usePersistentState } from "./usePersistentState.ts";

export type SearchSettings = {
  required: Requirement[];
  includeCrafted: boolean;
  /** 빌더에서 고른 방어구 부위를 그대로 쓰기 */
  fixParts: ArmorPart[];
  excluded: number[];
  /** 남는 슬롯이 많은 것 / 기대 대미지가 큰 것 (M4) / 속성 내성이 큰 것 / 무기별 최대 대미지 순위 (M4.5) */
  objective: "slots" | "damage" | "resist" | "weapons";
  /** 내성을 볼 속성 (여러 개면 합) */
  resistElements: ResKey[];
  /** 대미지 목표에서 내성 합 하한 (null = 조건 없음) */
  resistMin: number | null;
  /** 무기 순위: 무기종 (null = 빌더에서 고른 무기의 종류) */
  rankKind: WeaponKind | null;
  /** 무기 순위: 상대의 약점 속성 (null = 모든 속성에 같은 속성 육질) */
  weakElement: ResKey | null;
  /** 무기 순위: 약점이 아닌 속성의 육질 */
  otherElementHitzone: number;
};

export const SETTINGS_KEY = "wildssim.search.v1";
export const defaultSettings = (): SearchSettings => ({
  required: [],
  includeCrafted: true,
  fixParts: [],
  excluded: [],
  objective: "slots",
  resistElements: ["fire"],
  resistMin: null,
  rankKind: null,
  weakElement: null,
  otherElementHitzone: 10,
});

export const elementsLabel = (elements: ResKey[]) => elements.map((k) => RES_KO[k]).join("+");

type Props = { ix: GameIndex; profile: Profile; goBuilder: () => void };

export function Search({ ix, profile, goBuilder }: Props) {
  const [stored, setSettings] = usePersistentState<SearchSettings>(SETTINGS_KEY, defaultSettings);
  const settings = { ...defaultSettings(), ...stored };
  const [build, setBuild] = usePersistentState<Build>(BUILD_KEY, emptyBuild);
  // build 는 빌더와 같은 저장값. 무기·고정 부위를 읽고, 결과를 보낼 때 덮어쓴다
  const effective = useMemo(() => applyProfile(build, profile), [build, profile]);
  const [damageSettings, setDamageSettings] = useDamageSettings();
  const savedBuilds = useSavedBuilds(ix);
  const weaponForDamage = useMemo(() => resolveWeapon(ix, effective.weaponId, effective.artianUid, profile), [ix, effective, profile]);
  const damageMode = settings.objective === "damage";
  const resistMode = settings.objective === "resist";
  const weaponsMode = settings.objective === "weapons";
  const damageReady = damageMode && "stats" in weaponForDamage;
  const elements = settings.resistElements;

  const [result, setResult] = useState<SearchOutput | null>(null);
  const [busy, setBusy] = useState<"search" | "extra" | "tradeoff" | "weapons" | null>(null);
  const [ranking, setRanking] = useState<{ done: number; total: number; value: WeaponRanking | null; partial: WeaponRanking["entries"] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extra, setExtra] = useState<{ done: number; total: number; found: ExtraSkill[] } | null>(null);
  const [tradeoff, setTradeoff] = useState<{ done: number; total: number; points: TradeoffPoint[] } | null>(null);
  const ticket = useRef(0);

  const update = (fn: (s: SearchSettings) => SearchSettings) => setSettings((s) => fn({ ...defaultSettings(), ...s }));

  // 조건이 바뀌면 이전 결과는 맞지 않으니 지운다
  // 내성↔대미지 표는 하한과 관계없이 계산하니, 하한만 바뀌면 남겨 둔다
  const { resistMin: _min, ...withoutMin } = settings;
  const baseKey = JSON.stringify([
    withoutMin,
    effective.weaponId,
    effective.weaponBonus,
    profile.talismans.length,
    profile.transcended,
    damageMode ? [damageSettings, weaponForDamage] : null,
    weaponsMode ? [damageSettings, profile.artian] : null,
  ]);
  const inputKey = JSON.stringify([baseKey, settings.resistMin]);
  useEffect(() => {
    ticket.current++;
    setResult(null);
    setExtra(null);
    setRanking(null);
    setBusy(null);
  }, [inputKey]);
  useEffect(() => setTradeoff(null), [baseKey]);

  const fixed: Partial<Record<ArmorPart, number>> = {};
  for (const part of settings.fixParts) {
    const eq = effective.armor[part];
    if (eq) fixed[part] = eq.pieceId;
  }
  const requestInput = () => ({
    weaponId: effective.weaponId,
    ...(effective.weaponBonus ? { weaponBonus: effective.weaponBonus } : {}),
    ...(effective.artianUid ? { artianUid: effective.artianUid } : {}),
    talismans: profile.talismans,
    transcended: profile.transcended,
    required: settings.required,
    fixed,
    excluded: settings.excluded,
    includeCrafted: settings.includeCrafted,
    limit: damageMode ? 5 : 8,
    ...(damageMode && "stats" in weaponForDamage ? { damage: { weapon: weaponForDamage.stats, settings: damageSettings } } : {}),
    ...((resistMode || damageMode) && elements.length
      ? { resist: { elements, ...(damageMode && settings.resistMin !== null ? { min: settings.resistMin } : {}) } }
      : {}),
  });
  const builderKind = effective.weaponId !== null ? (ix.weapon.get(effective.weaponId)?.kind ?? null) : null;
  const rankKind: WeaponKind = settings.rankKind ?? builderKind ?? "great-sword";
  /** "이 중 하나는 꼭" 규칙이 걸리는 무기종 (대미지 목표에서만) */
  const oneOfKind = weaponsMode ? rankKind : damageMode ? builderKind : null;
  const canSearch = weaponsMode ? true : damageMode ? damageReady : resistMode ? elements.length > 0 : settings.required.length > 0;

  const run = async (kind: "search" | "extra" | "tradeoff" | "weapons") => {
    const my = ++ticket.current;
    setBusy(kind);
    setError(null);
    if (kind === "extra") setExtra({ done: 0, total: 0, found: [] });
    try {
      const c = getSearchClient(ix.data);
      if (kind === "weapons") {
        setRanking({ done: 0, total: 1, value: null, partial: [] });
        const { weaponId: _w, weaponBonus: _b, artianUid: _a, damage: _d, resist: _r, ...input } = requestInput();
        const value = await c.run("weapons", { ...input, weaponId: null }, {
          rank: {
            settings: damageSettings,
            weapons: {
              kind: rankKind,
              artian: profile.artian,
              top: 10,
              weakElement: settings.weakElement,
              otherElementHitzone: settings.otherElementHitzone,
            },
          },
          onProgress: (done, total, partial) => {
            if (my === ticket.current) setRanking({ done, total, value: null, partial: (partial as WeaponRanking["entries"]) ?? [] });
          },
        });
        if (my === ticket.current) setRanking({ done: 1, total: 1, value, partial: value.entries });
      } else if (kind === "tradeoff") {
        setTradeoff({ done: 0, total: 1, points: [] });
        const input = requestInput();
        const points = await c.run("tradeoff", { ...input, resist: { elements } }, {
          onProgress: (done, total, partial) => {
            if (my === ticket.current) setTradeoff({ done, total, points: (partial as TradeoffPoint[]) ?? [] });
          },
        });
        if (my === ticket.current) setTradeoff({ done: 1, total: 1, points });
      } else if (kind === "search") {
        const out = await c.search(requestInput());
        if (my === ticket.current) setResult(out);
      } else {
        const found = await c.extraSkills(requestInput(), (done, total, partial) => {
          if (my === ticket.current) setExtra({ done, total, found: partial });
        });
        if (my === ticket.current) setExtra((e) => ({ done: e?.total ?? 0, total: e?.total ?? 0, found }));
      }
    } catch (e) {
      if (my === ticket.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (my === ticket.current) setBusy(null);
    }
  };

  const weapon = effective.weaponId !== null ? ix.weapon.get(effective.weaponId) : undefined;
  const bestDamage = result?.status === "ok" ? result.hits[0]?.damage : undefined;
  const bestHit = result?.status === "ok" ? result.hits[0] : undefined;
  const bestConditions = useMemo(
    () => (bestHit && "stats" in weaponForDamage ? damageOfSummary(ix, summarize(bestHit.build, ix), weaponForDamage.stats, damageSettings).conditions : []),
    [bestHit, weaponForDamage, ix, damageSettings],
  );
  const rankTop = ranking?.partial[0];
  const rankConditions = useMemo(
    () => (rankTop?.hit ? damageOfSummary(ix, summarize(rankTop.hit.build, ix), rankTop.stats, damageSettings).conditions : []),
    [rankTop, ix, damageSettings],
  );
  const weaponSkillsWithoutWeapon = weapon ? [] : settings.required.filter((r) => ix.skill.get(r.skillId)?.kind === "weapon");
  const builderBuildFor = (hit: SearchHit, withWeapon = false): Build =>
    withWeapon
      ? hit.build
      : { ...build, weaponDecorations: hit.build.weaponDecorations, armor: hit.build.armor, talisman: hit.build.talisman };
  const saveHit = (hit: SearchHit, withWeapon = false) => savedBuilds.save(profile.id, builderBuildFor(hit, withWeapon)).name;
  const sendToBuilder = (hit: SearchHit, withWeapon = false) => {
    // 빌더 쪽 무기 선택(아티아 uid 등)은 그대로 두고 방어구·호석·장식주만 바꾼다 (무기 순위에서는 무기까지)
    // 화면이 바로 바뀌어 이 컴포넌트의 저장 효과가 돌지 않으니 직접 저장한다
    const next = builderBuildFor(hit, withWeapon);
    try {
      localStorage.setItem(BUILD_KEY, JSON.stringify(next));
      if (withWeapon && hit.build.weaponId !== null) {
        const kind = ix.weapon.get(hit.build.weaponId)?.kind;
        if (kind) localStorage.setItem(WEAPON_KIND_KEY, JSON.stringify(kind));
      }
    } catch {
      // 저장이 막혀 있으면 빌더에 반영되지 않음
    }
    setBuild(next);
    goBuilder();
  };

  return (
    <div className="builder search-view">
      <section className="panel" aria-label="탐색 조건">
        <div className="panel-head">
          <h2>원하는 스킬</h2>
          <button type="button" className="ghost" disabled={!settings.required.length} onClick={() => update((s) => ({ ...s, required: [] }))}>
            모두 지우기
          </button>
        </div>
        <RequirementList ix={ix} required={settings.required} onChange={(required) => update((s) => ({ ...s, required }))} />
        {weaponRule(builderKind).required.length > 0 && (
          <p className="note">
            {WEAPON_KIND_LABEL[builderKind!]}은 {weaponRule(builderKind).required.map((r) => `${r.name} ${r.level}`).join(" · ")}을(를) 자동으로 넣고 찾아요.
            {weaponRule(builderKind).required.some((r) => r.yields) &&
              ` 슬롯이 모자라면 ${weaponRule(builderKind).required.filter((r) => r.yields).map((r) => r.name).join(" · ")}은(는) 빼고 찾아요.`}
          </p>
        )}

        {oneOfKind && weaponRule(oneOfKind).oneOf.length > 0 && (
          <p className="note">
            {WEAPON_KIND_LABEL[oneOfKind]}은 예리도가 빨리 닳아서{" "}
            {weaponRule(oneOfKind).oneOf.map((r) => `${r.name} ${r.level}`).join(" · ")} 중 하나는 꼭 넣고 찾아요. 하나를 원하는 스킬에 직접 고르면 그걸 따라요.
          </p>
        )}

        <h3>목표</h3>
        <div className="objective small">
          <label className="check">
            <input type="radio" name="objective" checked={settings.objective === "slots"} onChange={() => update((s) => ({ ...s, objective: "slots" }))} />
            남는 슬롯 많이
          </label>
          <label className="check">
            <input type="radio" name="objective" checked={damageMode} onChange={() => update((s) => ({ ...s, objective: "damage" }))} />
            기대 대미지 최대
          </label>
          <label className="check">
            <input type="radio" name="objective" checked={resistMode} onChange={() => update((s) => ({ ...s, objective: "resist" }))} />
            속성 내성 최대
          </label>
          <label className="check">
            <input type="radio" name="objective" checked={weaponsMode} onChange={() => update((s) => ({ ...s, objective: "weapons" }))} />
            무기별 최대 대미지
          </label>
        </div>
        {weaponsMode && (
          <>
            <label className="small num-row">
              <span>무기종</span>
              <select value={rankKind} onChange={(e) => update((s) => ({ ...s, rankKind: e.target.value as WeaponKind }))}>
                {(Object.keys(WEAPON_KIND_LABEL) as WeaponKind[]).map((k) => (
                  <option key={k} value={k}>
                    {WEAPON_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="small num-row">
              <span>상대 약점 속성</span>
              <select
                value={settings.weakElement ?? ""}
                onChange={(e) => update((s) => ({ ...s, weakElement: e.target.value === "" ? null : (e.target.value as ResKey) }))}
              >
                <option value="">따지지 않음 (모든 속성 같은 육질)</option>
                {RES_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {RES_KO[k]}
                  </option>
                ))}
              </select>
            </label>
            {settings.weakElement && (
              <label className="small num-row">
                <span>다른 속성의 속성 육질</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={settings.otherElementHitzone}
                  onChange={(e) => update((s) => ({ ...s, otherElementHitzone: Math.max(0, Math.round(Number(e.target.value) || 0)) }))}
                />
              </label>
            )}
            <p className="muted small">
              이 무기종의 무기(일반 무기 + {profile.name}의 아티아 무기)마다, 원하는 스킬은 지키면서 낼 수 있는 최대 기대 대미지를 구해 위에서 10개를 보여줘요.
              원하는 스킬은 없어도 돼요. 생존 스킬(예: 귀마개)을 넣으면 그만큼 대미지가 얼마나 줄어드는지도 보여줘요. 10~30초 걸려요.
            </p>
            <DamageSettingsEditor
              settings={damageSettings}
              setSettings={setDamageSettings}
              active={rankConditions}
              kind={rankKind}
            />
          </>
        )}
        {resistMode && (
          <>
            <ElementPicker value={elements} onChange={(resistElements) => update((s) => ({ ...s, resistElements }))} />
            <p className="muted small">
              원하는 스킬은 지키면서 고른 속성의 내성 합(방어구 + 내성 스킬 + 방어 스킬)이 가장 큰 조합을 찾아요. 같으면 남는 슬롯이 많은 것부터.
              대미지 스킬도 유지하고 싶으면 원하는 스킬에 넣거나, "기대 대미지 최대"에서 내성 하한을 거세요.
            </p>
          </>
        )}
        {damageMode && (
          <>
            <p className="muted small">
              원하는 스킬은 지키면서(없어도 돼요) 기대 대미지가 가장 큰 조합을 찾아요. 몇 초 걸려요.
              {"problem" in weaponForDamage && (
                <>
                  <br />
                  <span className="warn">{weaponForDamage.problem}</span>
                </>
              )}
            </p>
            <DamageSettingsEditor
              settings={damageSettings}
              setSettings={setDamageSettings}
              active={bestConditions}
              kind={"stats" in weaponForDamage ? weaponForDamage.stats.kind : null}
            />
            <div className="resist-limit">
              <h3>속성 내성</h3>
              <ElementPicker value={elements} onChange={(resistElements) => update((s) => ({ ...s, resistElements }))} />
              <label className="small num-row">
                <span>{elementsLabel(elements) || "속성"} 내성 합</span>
                <input
                  type="number"
                  value={settings.resistMin ?? ""}
                  placeholder="조건 없음"
                  onChange={(e) => update((s) => ({ ...s, resistMin: e.target.value === "" ? null : Math.round(Number(e.target.value)) }))}
                />
                <span>이상</span>
              </label>
              <button type="button" disabled={!damageReady || !elements.length || busy !== null} onClick={() => run("tradeoff")}>
                {busy === "tradeoff" ? "계산 중…" : "내성 ↔ 대미지 비교"}
              </button>
              <p className="muted small">내성을 얼마나 올리면 대미지가 얼마나 줄어드는지 몇 단계로 보여줘요. 5~10초 걸려요.</p>
            </div>
          </>
        )}

        <h3>기준</h3>
        <p className="small">
          {!weaponsMode && (
            <>
          무기: {weapon ? <strong>{weapon.name.ko}</strong> : <span className="muted">없음</span>}{" "}
          <button type="button" className="link" onClick={goBuilder}>
            빌더에서 바꾸기
          </button>
          {weaponSkillsWithoutWeapon.length > 0 && (
            <>
              <br />
              <span className="warn">
                {weaponSkillsWithoutWeapon.map((r) => ix.skill.get(r.skillId)?.name.ko).join(", ")}은(는) 무기 스킬이라 무기 슬롯 장식주로 맞춰요. 빌더에서 무기를 먼저 고르세요.
              </span>
            </>
          )}
          <br />
            </>
          )}
          <span className="muted">
            보유 호석 {profile.talismans.length}개 · 한계돌파 방어구 {profile.transcended.length}개 · 장식주는 모두 있다고 봐요
          </span>
        </p>
        <label className="check small">
          <input type="checkbox" checked={settings.includeCrafted} onChange={(e) => update((s) => ({ ...s, includeCrafted: e.target.checked }))} />
          제작 호석도 후보로 쓰기
        </label>
        <div className="small fix-parts">
          <span className="muted">빌더 방어구 고정:</span>
          {ARMOR_PARTS.map((part) => {
            const eq = effective.armor[part];
            const on = settings.fixParts.includes(part);
            return (
              <label key={part} className="check" title={eq ? ix.armor.get(eq.pieceId)?.name.ko : "빌더에서 고른 방어구 없음"}>
                <input
                  type="checkbox"
                  disabled={!eq}
                  checked={on && !!eq}
                  onChange={(e) => update((s) => ({ ...s, fixParts: e.target.checked ? [...s.fixParts, part] : s.fixParts.filter((p) => p !== part) }))}
                />
                {PART_LABEL[part]}
              </label>
            );
          })}
        </div>
        {settings.excluded.length > 0 && (
          <div className="small excluded">
            <span className="muted">뺀 방어구:</span>
            {settings.excluded.map((id) => (
              <button key={id} type="button" className="chip" title="다시 쓰기" onClick={() => update((s) => ({ ...s, excluded: s.excluded.filter((x) => x !== id) }))}>
                {ix.armor.get(id)?.name.ko ?? id} ×
              </button>
            ))}
          </div>
        )}

        <div className="search-actions">
          {weaponsMode ? (
            <button type="button" className="primary" disabled={busy !== null} onClick={() => run("weapons")}>
              {busy === "weapons" ? "계산 중…" : `${WEAPON_KIND_LABEL[rankKind]} 순위 보기`}
            </button>
          ) : (
            <>
              <button type="button" className="primary" disabled={!canSearch || busy !== null} onClick={() => run("search")}>
                {busy === "search" ? "찾는 중…" : "장비 찾기"}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => run("extra")}>
                {busy === "extra" ? "확인 중…" : "가능한 레벨 보기"}
              </button>
            </>
          )}
        </div>
        {error && <p className="problems">{error}</p>}
        {extra && (
          <ExtraList
            ix={ix}
            extra={extra}
            busy={busy === "extra"}
            onAdd={(skillId, level) =>
              update((s) => {
                const has = s.required.some((r) => r.skillId === skillId);
                const required = has
                  ? s.required.flatMap((r) => (r.skillId !== skillId ? [r] : level > 0 ? [{ skillId, level }] : []))
                  : level > 0 ? [...s.required, { skillId, level }] : s.required;
                return { ...s, required };
              })
            }
          />
        )}
      </section>

      <section className="panel results" aria-label="탐색 결과">
        <h2>결과</h2>
        {weaponsMode && ranking && (
          <WeaponRankView
            ix={ix}
            profile={profile}
            ranking={ranking}
            busy={busy === "weapons"}
            required={settings.required}
            renderHit={(hit) => (
              <HitCard
                ix={ix}
                hit={hit}
                required={settings.required}
                elements={elements}
                onUse={() => sendToBuilder(hit, true)}
                onSave={() => saveHit(hit, true)}
                onExclude={(id) => update((s) => ({ ...s, excluded: [...s.excluded, id] }))}
              />
            )}
          />
        )}
        {!result && !busy && !(weaponsMode && ranking) && (
          <p className="note">
            {weaponsMode
              ? '무기종을 고르고 "순위 보기"를 누르세요. 무기마다 낼 수 있는 최대 기대 대미지로 줄 세워요.'
              : damageMode
              ? '"장비 찾기"를 누르면 기대 대미지가 큰 조합부터 보여줘요.'
              : resistMode
                ? '속성을 고르고 "장비 찾기"를 누르세요. 내성이 큰 조합부터 보여줘요.'
                : '스킬을 고르고 "장비 찾기"를 누르세요. 남는 슬롯이 많은 조합부터 보여줘요.'}
          </p>
        )}
        {tradeoff && (
          <TradeoffTable
            elements={elements}
            data={tradeoff}
            busy={busy === "tradeoff"}
            onUse={sendToBuilder}
            onSetMin={(resistMin) => update((s) => ({ ...s, resistMin }))}
          />
        )}
        {busy === "search" && <p className="note">찾는 중…</p>}
        {result?.status === "infeasible" && (
          <p className="note">이 헌터의 장비로는 이 조건을 맞출 수 없어요. "가능한 레벨 보기"를 누르면 어느 스킬을 얼마나 낮추면 되는지 알려줘요.</p>
        )}
        {result?.status === "ok" && (
          <>
            <p className="muted small">
              {result.hits.length}개 · {result.stats.ms}ms (후보 방어구 {result.stats.armor} · 호석 {result.stats.talismans})
            </p>
            {result.hits.map((hit, i) => (
              <HitCard
                key={i}
                ix={ix}
                hit={hit}
                required={settings.required}
                bestDamage={bestDamage}
                elements={elements}
                onUse={() => sendToBuilder(hit)}
                onSave={() => saveHit(hit)}
                onExclude={(id) => update((s) => ({ ...s, excluded: [...s.excluded, id] }))}
              />
            ))}
          </>
        )}
      </section>
    </div>
  );
}

// ---------------- 조건 ----------------

function levelOptions(ix: GameIndex, skillId: number): { level: number; label: string }[] {
  const s = ix.skill.get(skillId)!;
  if (s.kind === "set" || s.kind === "group") {
    return (ix.bonus.get(skillId)?.thresholds ?? []).map((t) => ({
      level: t.level,
      label: `${s.ranks.find((r) => r.level === t.level)?.name?.ko ?? "Lv" + t.level} (${t.pieces}부위)`,
    }));
  }
  return Array.from({ length: s.maxLevel }, (_, i) => ({ level: i + 1, label: `Lv${i + 1}` }));
}

const KIND_LABEL = { weapon: "무기 스킬", armor: "방어구 스킬", set: "시리즈", group: "그룹" } as const;

export function RequirementList({ ix, required, onChange }: { ix: GameIndex; required: Requirement[]; onChange: (r: Requirement[]) => void }) {
  const items = useMemo((): PickerItem<number>[] => {
    const usable = new Set<number>();
    for (const p of ix.data.armor) [...p.skills.map((s) => s.skillId), ...p.bonusSkills].forEach((id) => usable.add(id));
    for (const d of ix.data.decorations) d.skills.forEach((s) => usable.add(s.skillId));
    for (const c of ix.data.charms) c.skills.forEach((s) => usable.add(s.skillId));
    for (const w of ix.data.weapons) w.skills.forEach((s) => usable.add(s.skillId));
    return ix.data.skills
      .filter((s) => usable.has(s.id) && (s.kind === "set" || s.kind === "group" ? ix.bonus.has(s.id) : true))
      .map((s) => ({ key: s.id, label: s.name.ko, detail: `${KIND_LABEL[s.kind as keyof typeof KIND_LABEL] ?? s.kind} · 최대 ${s.kind === "set" || s.kind === "group" ? (ix.bonus.get(s.id)?.thresholds.at(-1)?.pieces ?? "?") + "부위" : "Lv" + s.maxLevel}`, search: s.name.en }))
      .sort((a, b) => a.label.localeCompare(b.label, "ko"));
  }, [ix]);
  const available = items.filter((i) => !required.some((r) => r.skillId === i.key));

  return (
    <div className="requirements">
      {required.length === 0 && <p className="note">아직 고른 스킬이 없어요.</p>}
      {required.map((r) => {
        const s = ix.skill.get(r.skillId);
        if (!s) return null;
        const options = levelOptions(ix, r.skillId);
        return (
          <div key={r.skillId} className="req-row">
            <span className="name">
              {s.name.ko}
              {(s.kind === "set" || s.kind === "group") && <span className={`tag ${s.kind}`}>{s.kind === "set" ? "시리즈" : "그룹"}</span>}
            </span>
            <select
              aria-label={`${s.name.ko} 레벨`}
              value={r.level}
              onChange={(e) => onChange(required.map((x) => (x.skillId === r.skillId ? { ...x, level: Number(e.target.value) } : x)))}
            >
              {options.map((o) => (
                <option key={o.level} value={o.level}>
                  {o.label}
                </option>
              ))}
            </select>
            <button type="button" className="ghost icon" aria-label={`${s.name.ko} 빼기`} onClick={() => onChange(required.filter((x) => x.skillId !== r.skillId))}>
              ×
            </button>
          </div>
        );
      })}
      <Picker
        items={available}
        value={null}
        placeholder="스킬 추가 (이름·초성 검색)"
        onChange={(id) => {
          if (id === null) return;
          const top = levelOptions(ix, id).at(-1)?.level ?? 1;
          onChange([...required, { skillId: id, level: top }]);
        }}
      />
    </div>
  );
}

function ExtraList({ ix, extra, busy, onAdd }: { ix: GameIndex; extra: { done: number; total: number; found: ExtraSkill[] }; busy: boolean; onAdd: (skillId: number, level: number) => void }) {
  const sorted = [...extra.found].sort((a, b) => (ix.skill.get(a.skillId)?.name.ko ?? "").localeCompare(ix.skill.get(b.skillId)?.name.ko ?? "", "ko"));
  const lower = sorted.filter((e) => e.best < e.current);
  const raise = sorted.filter((e) => e.best > e.current);
  const levelLabel = (skillId: number, level: number) => {
    const s = ix.skill.get(skillId)!;
    if (level === 0) return "빼기";
    return s.kind === "set" || s.kind === "group" ? (s.ranks.find((r) => r.level === level)?.name?.ko ?? `Lv${level}`) : `Lv${level}`;
  };
  const chips = (list: ExtraSkill[], title: string) => (
    <div className="extra-list">
      {list.map((e) => (
        <button key={e.skillId} type="button" className="chip" title={title} onClick={() => onAdd(e.skillId, e.best)}>
          {ix.skill.get(e.skillId)!.name.ko} {e.current > 0 ? `Lv${e.current}→` : ""}
          {levelLabel(e.skillId, e.best)}
        </button>
      ))}
    </div>
  );
  return (
    <div className="extra">
      {busy && (
        <>
          <h3>
            확인 중 {extra.total > 0 && <span className="muted small">({extra.done}/{extra.total})</span>}
          </h3>
          <progress max={extra.total || 1} value={extra.done} />
        </>
      )}
      {lower.length > 0 && (
        <>
          <h3>낮추면 맞출 수 있어요</h3>
          {chips(lower, "이 레벨로 낮추기")}
          <p className="muted small">다른 조건은 그대로 두고 이 스킬 하나만 낮췄을 때의 최고 레벨이에요.</p>
        </>
      )}
      {raise.length > 0 && (
        <>
          <h3>더 넣을 수 있는 스킬</h3>
          {chips(raise, "원하는 스킬에 넣기")}
          <p className="muted small">누르면 그 레벨로 원하는 스킬에 넣어요. 하나씩 넣고 다시 확인하세요 (둘을 함께 최고로 올리지는 못할 수 있어요).</p>
        </>
      )}
      {!busy && sorted.length === 0 && <p className="note">더 올리거나 낮출 수 있는 스킬이 없어요. 원하는 스킬 중 하나를 빼 보세요.</p>}
    </div>
  );
}

// ---------------- 결과 ----------------

function HitCard({
  ix, hit, required, bestDamage, elements, onUse, onSave, onExclude,
}: {
  ix: GameIndex; hit: SearchHit; required: Requirement[]; bestDamage?: number; elements: ResKey[];
  onUse: () => void; onSave: () => string; onExclude: (pieceId: number) => void;
}) {
  // 결과가 바뀌면(같은 자리라도) 다시 저장할 수 있게, 저장한 결과를 함께 기억한다
  const [saved, setSaved] = useState<{ hit: SearchHit; name: string } | null>(null);
  const savedAs = saved?.hit === hit ? saved.name : null;
  const summary = useMemo(() => summarize(hit.build, ix), [hit, ix]);
  const res = useMemo(() => resistOfSummary(ix, summary).total, [ix, summary]);
  const want = new Set(required.map((r) => r.skillId));
  const decoCounts = new Map<number, number>();
  for (const s of summary.slots) if (s.decorationId !== null) decoCounts.set(s.decorationId, (decoCounts.get(s.decorationId) ?? 0) + 1);
  const t = hit.build.talisman;
  const others = summary.skills.filter((s) => !want.has(s.skillId));

  return (
    <article className="hit">
      <div className="hit-head">
        <span>
          {hit.damage !== undefined && (
            <>
              기대 대미지 <strong className="dmg">{hit.damage.toFixed(1)}</strong>
              {bestDamage && Math.abs(hit.damage - bestDamage) > 1e-6 && <span className="muted small"> ({hit.damage > bestDamage ? "+" : ""}{(((hit.damage - bestDamage) / bestDamage) * 100).toFixed(1)}%)</span>}
              {" · "}
            </>
          )}
          {hit.resist !== undefined && (
            <>
              {elements.length > 1 ? `${elementsLabel(elements)} 내성 합` : `${elementsLabel(elements)} 내성`} <strong className="res">{hit.resist}</strong>
              {elements.length > 1 && <span className="muted small"> ({elements.map((k) => `${RES_KO[k]} ${res[k]}`).join(" · ")})</span>}
              {" · "}
            </>
          )}
          남는 슬롯 <strong>{hit.spareSlots}</strong> · 방어력 {hit.defense}
        </span>
        <span className="hit-buttons">
          <button
            type="button"
            className="ghost"
            disabled={savedAs !== null}
            title={savedAs ? `빌더의 "저장한 세팅"에 "${savedAs}"(으)로 저장됨` : "이 세팅을 빌더의 저장한 세팅에 남기기"}
            onClick={() => setSaved({ hit, name: onSave() })}
          >
            {savedAs ? "저장됨 ✓" : "저장"}
          </button>
          <button type="button" className="primary" onClick={onUse}>
            빌더로 보내기
          </button>
        </span>
      </div>
      <ul className="hit-armor">
        {ARMOR_PARTS.map((part) => {
          const eq = hit.build.armor[part]!;
          const piece = ix.armor.get(eq.pieceId)!;
          return (
            <li key={part}>
              <span className="muted">{PART_LABEL[part]}</span> {piece.name.ko}
              {eq.transcended && <span className="tag transcend">한계돌파</span>}
              <button type="button" className="link small" title="이 방어구 없이 다시 찾기" onClick={() => onExclude(piece.id)}>
                빼기
              </button>
            </li>
          );
        })}
        <li>
          <span className="muted">호석</span>{" "}
          {t?.kind === "owned"
            ? `R${t.talisman.rarity} ` + t.talisman.skills.map((s) => `${ix.skill.get(s.skillId)?.name.ko} ${s.level}`).join(" / ")
            : t?.kind === "crafted"
              ? `${ix.charm.get(t.charmId)?.name.ko} (제작)`
              : "없어도 됨"}
        </li>
      </ul>
      <p className="small">
        <span className="muted">장식주 </span>
        {[...decoCounts].map(([id, n]) => `${ix.decoration.get(id)?.name.ko}${n > 1 ? ` ×${n}` : ""}`).join(", ") || "없음"}
      </p>
      {others.length > 0 && (
        <p className="small muted">
          덤 스킬: {others.map((s) => `${ix.skill.get(s.skillId)?.name.ko} ${s.level}`).join(", ")}
        </p>
      )}
      {summary.bonuses.some((b) => b.level > 0 && !want.has(b.skillId)) && (
        <p className="small muted">
          덤 시리즈·그룹:{" "}
          {summary.bonuses
            .filter((b) => b.level > 0 && !want.has(b.skillId))
            .map((b) => ix.skill.get(b.skillId)?.name.ko)
            .join(", ")}
        </p>
      )}
    </article>
  );
}

// ---------------- 속성 내성 ----------------

function ElementPicker({ value, onChange }: { value: ResKey[]; onChange: (v: ResKey[]) => void }) {
  return (
    <div className="elements small" role="group" aria-label="내성 속성">
      {RES_KEYS.map((k) => (
        <label key={k} className="check">
          <input
            type="checkbox"
            checked={value.includes(k)}
            onChange={(e) => onChange(e.target.checked ? RES_KEYS.filter((x) => x === k || value.includes(x)) : value.filter((x) => x !== k))}
          />
          {RES_KO[k]}
        </label>
      ))}
    </div>
  );
}

function TradeoffTable({
  elements, data, busy, onUse, onSetMin,
}: {
  elements: ResKey[];
  data: { done: number; total: number; points: TradeoffPoint[] };
  busy: boolean;
  onUse: (hit: SearchHit) => void;
  onSetMin: (min: number) => void;
}) {
  const top = data.points[0]?.hit.damage;
  return (
    <div className="tradeoff">
      <h3>{elementsLabel(elements)} 내성 ↔ 대미지</h3>
      {busy && <progress max={data.total || 1} value={data.done} />}
      {!busy && data.points.length === 0 && <p className="note">이 조건을 맞추는 빌드가 없어요.</p>}
      {data.points.length > 0 && (
        <table className="small">
          <thead>
            <tr>
              <th>{elements.length > 1 ? "내성 합" : `${elementsLabel(elements)} 내성`}</th>
              <th>기대 대미지</th>
              <th>변화</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.points.map((p, i) => {
              const d = p.hit.damage!;
              const pct = top ? ((d - top) / top) * 100 : 0;
              return (
                <tr key={i}>
                  <td>
                    <strong>{p.hit.resist}</strong>
                    {i === 0 && <span className="muted"> (대미지 최대)</span>}
                  </td>
                  <td>{d.toFixed(1)}</td>
                  <td className={pct < -0.05 ? "warn" : "muted"}>{pct < -0.05 ? `${pct.toFixed(1)}%` : "같음"}</td>
                  <td>
                    <button type="button" className="link" title="이 내성을 하한으로 걸고 장비 찾기 조건에 넣기" onClick={() => onSetMin(p.hit.resist!)}>
                      하한으로
                    </button>{" "}
                    <button type="button" className="link" onClick={() => onUse(p.hit)}>
                      빌더로
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {!busy && data.points.length > 1 && (
        <p className="muted small">
          맨 아래 줄이 이 장비로 낼 수 있는 최대 내성이에요. 대미지가 "같음"인 줄은 손해 없이 올릴 수 있는 내성이에요. 대미지는 원하는 스킬과 대미지 가정을 지킨 값이에요.
        </p>
      )}
    </div>
  );
}
