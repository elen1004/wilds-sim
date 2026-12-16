// M3.5 호석 탭: 목표 빌드별 내 호석 순위, 필요 호석 역탐색, 새 호석 판정, 호석 정리.

import { useMemo, useRef, useState } from "react";
import type { Build, GameIndex, WeaponBonus } from "../core/build.ts";
import { PART_LABEL } from "../core/build.ts";
import type { Profile } from "../core/profile.ts";
import type { NeededOutput, Requirement } from "../core/search.ts";
import { possibleRarities } from "../core/talismanPool.ts";
import type { Outcome, Ranking, Verdict } from "../core/talismanTools.ts";
import { dominatedTalismans } from "../core/talismanTools.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import type { OwnedTalisman } from "../data/talismans.ts";
import type { SearchRequestInput } from "../worker/protocol.ts";
import { BUILD_KEY } from "./Builder.tsx";
import { TalismanQuickAdd } from "./Inventory.tsx";
import { slotMark, talismanLabel } from "./labels.ts";
import type { ResKey } from "../core/resist.ts";
import type { SearchSettings } from "./Search.tsx";
import { RequirementList, SETTINGS_KEY, defaultSettings, elementsLabel } from "./Search.tsx";
import { getSearchClient } from "./searchClient.ts";
import { readDamageSettings, resolveWeapon } from "./Damage.tsx";
import { usePersistentState } from "./usePersistentState.ts";

/** 목표 빌드: 무기 + 원하는 스킬. 방어구는 자유 */
export type Target = {
  id: string;
  name: string;
  weaponId: number | null;
  weaponBonus?: WeaponBonus;
  artianUid?: string;
  required: Requirement[];
  includeCrafted: boolean;
  /** 없으면 "slots" (M3.5 때 저장한 목표) */
  objective?: "slots" | "damage" | "resist";
  /** 내성 속성과 (대미지 목표일 때) 하한 */
  resist?: { elements: ResKey[]; min: number | null };
};

const TARGETS_KEY = "wildssim.targets.v1";
const CURRENT = "current";

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** 탐색 탭의 지금 조건 + 빌더의 무기 */
function currentTarget(stored: Partial<SearchSettings>): Target {
  const s: SearchSettings = { ...defaultSettings(), ...stored };
  const b = readStored<Partial<Build>>(BUILD_KEY, {});
  return {
    id: CURRENT,
    name: "지금 탐색 조건",
    weaponId: b.weaponId ?? null,
    ...(b.weaponBonus ? { weaponBonus: b.weaponBonus } : {}),
    ...(b.artianUid ? { artianUid: b.artianUid } : {}),
    required: s.required,
    includeCrafted: s.includeCrafted,
    // 무기 순위 목표는 호석 탭에서는 빌더 무기의 대미지 최대로 본다
    objective: s.objective === "weapons" ? "damage" : s.objective,
    resist: { elements: s.resistElements, min: s.resistMin },
  };
}

const isDamage = (t: Target) => t.objective === "damage";
/** 계산할 수 있는 목표인지 (스킬 목표는 스킬이 있어야, 대미지 목표는 없어도 됨) */
const isResist = (t: Target) => t.objective === "resist" && !!t.resist?.elements.length;
const usableTarget = (t: Target) => t.required.length > 0 || isDamage(t) || isResist(t);

/**
 * 목표 + 헌터 프로필 → 탐색 요청. 아티아 무기는 이 헌터의 것이 있으면 그 값으로.
 * 대미지 목표면 대미지 설정(빌더·탐색 탭과 같은 것)을 붙인다. 무기 수치를 모르면 오류.
 */
function targetInput(ix: GameIndex, t: Target, profile: Profile, opts: { damage?: boolean } = {}): SearchRequestInput {
  const artian = t.artianUid ? profile.artian.find((a) => a.uid === t.artianUid) : undefined;
  const weaponBonus = artian ? { set: artian.setSkill, group: artian.groupSkill } : t.weaponBonus;
  const weaponId = artian?.weaponId ?? t.weaponId;
  const input: SearchRequestInput = {
    weaponId,
    ...(weaponBonus ? { weaponBonus } : {}),
    talismans: profile.talismans,
    transcended: profile.transcended,
    required: t.required,
    includeCrafted: t.includeCrafted,
  };
  if ((opts.damage ?? true) && isDamage(t)) {
    const w = resolveWeapon(ix, weaponId, artian?.uid, profile);
    if ("problem" in w) throw new Error(w.problem);
    input.damage = { weapon: w.stats, settings: readDamageSettings() };
    if (t.resist?.elements.length && t.resist.min !== null) input.resist = { elements: t.resist.elements, min: t.resist.min };
  }
  if ((opts.damage ?? true) && isResist(t)) input.resist = { elements: t.resist!.elements };
  return input;
}

function targetText(t: Target, ix: GameIndex): string {
  const weapon = t.weaponId !== null ? (ix.weapon.get(t.weaponId)?.name.ko ?? "?") : "무기 없음";
  const skills = t.required.map((r) => `${ix.skill.get(r.skillId)?.name.ko ?? "?"} ${r.level}`).join(" · ");
  const res = t.resist?.elements.length ? elementsLabel(t.resist.elements) : "";
  const goal = isDamage(t)
    ? ` · 대미지 최대${res && t.resist!.min !== null ? ` (${res} 내성 ${t.resist!.min} 이상)` : ""}`
    : isResist(t)
      ? ` · ${res} 내성 최대`
      : "";
  return `${weapon} — ${skills || "스킬 없음"}${goal}`;
}

const slotsLabel = (slots: { kind: string; size: number }[]) =>
  slots.length ? slots.map((s) => (s.kind === "weapon" ? "무기" : "방어구") + slotMark(s.size)).join(" ") : "슬롯 없음";

const outcomeText = (o: Outcome, damageTarget = false) =>
  !o.ok
    ? "불가능"
    : o.damage !== undefined
      ? `기대 대미지 ${o.damage.toFixed(1)}${o.resist !== undefined ? ` · 내성 ${o.resist}` : ""} · 남는 슬롯 ${o.spareSlots}`
      : o.resist !== undefined
        ? `내성 ${o.resist} · 남는 슬롯 ${o.spareSlots}`
      : damageTarget
        ? "가능 (대미지 계산은 생략)"
        : `가능 · 남는 슬롯 ${o.spareSlots}`;

type Props = { ix: GameIndex; profile: Profile; update: (fn: (p: Profile) => Profile) => void; goSearch: () => void };

export function Talismans({ ix, profile, update, goSearch }: Props) {
  const [saved, setSaved] = usePersistentState<Target[]>(TARGETS_KEY, () => []);
  // 탐색 탭과 같은 저장값. 여기서 스킬을 고치면 탐색 탭 조건도 함께 바뀐다
  const [stored, setStored] = usePersistentState<Partial<SearchSettings>>(SETTINGS_KEY, () => ({}));
  const current = useMemo(() => currentTarget(stored), [stored]);
  const targets = [current, ...saved];
  const [selectedId, setSelectedId] = useState(CURRENT);
  const target = targets.find((t) => t.id === selectedId) ?? current;
  const setRequired = (required: Requirement[]) =>
    target.id === CURRENT
      ? setStored((s) => ({ ...s, required }))
      : setSaved((xs) => xs.map((x) => (x.id === target.id ? { ...x, required } : x)));

  return (
    <div className="talisman-view">
      <section className="panel" aria-label="목표 빌드">
        <h2>목표 빌드</h2>
        <p className="muted small">
          무기와 원하는 스킬을 목표로 두고 호석을 비교해요. 방어구는 자유롭게 골라요. 아래에서 목표를 고르고 원하는 스킬을 넣으세요.
          무기·대미지·내성 조건은{" "}
          <button type="button" className="link" onClick={goSearch}>
            탐색 탭
          </button>
          에서 정해요.
        </p>
        <ul className="targets">
          {targets.map((t) => (
            <li key={t.id} className={t.id === target.id ? "on" : undefined}>
              <label>
                <input type="radio" name="target" checked={t.id === target.id} onChange={() => setSelectedId(t.id)} />
                <strong>{t.name}</strong> <span className="muted small">{targetText(t, ix)}</span>
              </label>
              {t.id !== CURRENT && (
                <button type="button" className="ghost icon" aria-label={`${t.name} 지우기`} onClick={() => setSaved((xs) => xs.filter((x) => x.id !== t.id))}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="target-skills">
          <h3>
            「{target.name}」의 원하는 스킬
            {target.id === CURRENT && <span className="muted small"> (탐색 탭 조건과 같이 바뀌어요)</span>}
          </h3>
          <RequirementList ix={ix} required={target.required} onChange={setRequired} />
        </div>
        <SaveTarget
          disabled={!usableTarget(current)}
          onSave={(name) => {
            const t = { ...current, id: crypto.randomUUID(), name };
            setSaved((xs) => [...xs, t]);
            setSelectedId(t.id);
          }}
        />
      </section>

      <RankPanel key={`rank-${target.id}-${JSON.stringify(target.required)}`} ix={ix} profile={profile} target={target} />
      <NeededPanel key={`needed-${target.id}-${JSON.stringify(target.required)}`} ix={ix} profile={profile} target={target} />
      <JudgePanel ix={ix} profile={profile} targets={targets} update={update} />
      <CleanupPanel ix={ix} profile={profile} />
    </div>
  );
}

function SaveTarget({ disabled, onSave }: { disabled: boolean; onSave: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <form
      className="save-target"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave(name.trim());
        setName("");
      }}
    >
      <input type="text" placeholder="이름 (예: 대검 회심)" value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} aria-label="목표 이름" />
      <button type="submit" disabled={disabled || !name.trim()}>
        지금 탐색 조건을 목표로 저장
      </button>
    </form>
  );
}

/** 요청 하나의 진행 상태 (새 요청이 오면 이전 결과는 버림) */
function useJob<T>() {
  const [state, setState] = useState<{ busy: boolean; result: T | null; error: string | null; progress: [number, number] | null }>({
    busy: false,
    result: null,
    error: null,
    progress: null,
  });
  const ticket = useRef(0);
  const run = async (fn: (onProgress: (done: number, total: number) => void) => Promise<T>) => {
    const my = ++ticket.current;
    setState({ busy: true, result: null, error: null, progress: null });
    try {
      const result = await fn((done, total) => my === ticket.current && setState((s) => ({ ...s, progress: [done, total] })));
      if (my === ticket.current) setState({ busy: false, result, error: null, progress: null });
    } catch (e) {
      if (my === ticket.current) setState({ busy: false, result: null, error: e instanceof Error ? e.message : String(e), progress: null });
    }
  };
  return { ...state, run };
}

function NoSkills({ name }: { name: string }) {
  return <p className="note">「{name}」에 원하는 스킬이 없어요. 위 목표 빌드에서 스킬을 넣으면 누를 수 있어요.</p>;
}

// ---------------- 내 호석 순위 ----------------

function RankPanel({ ix, profile, target }: { ix: GameIndex; profile: Profile; target: Target }) {
  const job = useJob<Ranking>();
  const [shown, setShown] = useState(15);
  const r = job.result;
  const gain = (o: Outcome) => {
    if (!r || !o.ok) return "";
    if (!r.baseline.ok) return "이 호석이 있어야 완성";
    if (o.damage !== undefined && r.baseline.damage) {
      const p = ((o.damage - r.baseline.damage) / r.baseline.damage) * 100;
      return p > 0.05 ? `감정 호석 없을 때보다 대미지 +${p.toFixed(1)}%` : "감정 호석 없을 때와 비슷";
    }
    if (o.resist !== undefined && r.baseline.resist !== undefined && o.resist !== r.baseline.resist) {
      const d = o.resist - r.baseline.resist;
      return `감정 호석 없을 때보다 내성 ${d > 0 ? "+" : ""}${d}`;
    }
    const d = o.spareSlots - r.baseline.spareSlots;
    return d > 0 ? `감정 호석 없을 때보다 슬롯 +${d}` : "감정 호석 없을 때와 같음";
  };
  return (
    <section className="panel" aria-label="내 호석 순위">
      <div className="panel-head">
        <h2>내 호석 순위</h2>
        <button
          type="button"
          className="primary"
          disabled={job.busy || !usableTarget(target) || !profile.talismans.length}
          onClick={() => job.run(async (p) => getSearchClient(ix.data).run("rank", targetInput(ix, target, profile), { onProgress: p }))}
        >
          {job.busy ? "계산 중…" : "순위 매기기"}
        </button>
      </div>
      <p className="muted small">
        {isDamage(target)
          ? "호석 하나씩 꽂고 방어구·장식주를 다시 맞췄을 때의 기대 대미지로 줄을 세워요. 10초쯤 걸려요. 다른 호석에 완전히 밀리는 호석은 건너뛰고, \"추정\"은 상위 빌드의 방어구 안에서만 계산한 값이에요."
          : isResist(target)
            ? `호석 하나씩 꽂고 방어구·장식주를 다시 맞췄을 때의 ${elementsLabel(target.resist!.elements)} 내성${target.resist!.elements.length > 1 ? " 합" : ""}, 그다음 남는 슬롯으로 줄을 세워요.`
            : "호석 하나씩 꽂고 방어구·장식주를 다시 맞췄을 때, 목표를 맞추는지와 남는 슬롯으로 줄을 세워요."}
      </p>
      {!usableTarget(target) && <NoSkills name={target.name} />}
      {job.progress && <progress max={job.progress[1]} value={job.progress[0]} />}
      {job.error && <p className="problems">{job.error}</p>}
      {r && (
        <>
          <p className="small">
            감정 호석 없이{target.includeCrafted ? " (제작 호석은 사용)" : ""}: <strong>{outcomeText(r.baseline)}</strong>
            {r.irrelevant > 0 && <span className="muted"> · 이 목표와 관계없는 호석 {r.irrelevant}개</span>}
            {!!r.skipped && <span className="muted"> · 다른 호석에 밀려 건너뛴 호석 {r.skipped}개</span>}
          </p>
          <ol className="rank-list">
            {r.entries.slice(0, shown).map((e, i) => {
              const t = profile.talismans[e.indices[0]];
              if (!t) return null;
              return (
                <li key={i} className={e.outcome.ok ? "ok" : "fail"}>
                  <div>{talismanLabel(t, ix)}</div>
                  <div className="small">
                    <strong>{outcomeText(e.outcome, isDamage(target))}</strong> <span className="muted">{gain(e.outcome)}</span>
                    {e.indices.length > 1 && <span className="muted"> · 같은 효과 {e.indices.length}개</span>}
                    {e.estimated && <span className="muted"> · 추정</span>}
                  </div>
                </li>
              );
            })}
          </ol>
          {r.entries.length > shown && (
            <button type="button" className="ghost" onClick={() => setShown((n) => n + 30)}>
              더 보기 ({r.entries.length - shown}개 남음)
            </button>
          )}
        </>
      )}
    </section>
  );
}

// ---------------- 필요 호석 ----------------

function NeededPanel({ ix, profile, target }: { ix: GameIndex; profile: Profile; target: Target }) {
  const job = useJob<NeededOutput>();
  const r = job.result;
  return (
    <section className="panel" aria-label="필요 호석">
      <div className="panel-head">
        <h2>필요 호석 찾기</h2>
        <button
          type="button"
          className="primary"
          disabled={job.busy || !target.required.length}
          onClick={() => job.run(async () => getSearchClient(ix.data).run("needed", targetInput(ix, target, profile, { damage: false })))}
        >
          {job.busy ? "찾는 중…" : "찾기"}
        </button>
      </div>
      <p className="muted small">이 목표를 완성하려면 호석에 무엇이 붙어야 하는지, 얻기 쉬운 것부터 보여줘요. 감정 호석 생성표로 실제로 나올 수 있는 조합만 찾아요.</p>
      {!target.required.length && <NoSkills name={target.name} />}
      {job.error && <p className="problems">{job.error}</p>}
      {r?.noTalismanNeeded && <p className="note">호석 없이도 이 목표를 맞출 수 있어요.</p>}
      {r && !r.noTalismanNeeded && (
        <>
          {r.ownedWorks && <p className="small">지금 가진 호석{target.includeCrafted ? "·제작 호석" : ""}으로도 맞출 수 있어요. 아래는 다른 방법이에요.</p>}
          {r.options.length === 0 && <p className="note">생성표의 어떤 호석으로도 이 목표는 맞출 수 없어요. 스킬 레벨을 낮춰 보세요.</p>}
          <ol className="needed-list">
            {r.options.map((o, i) => (
              <li key={i}>
                <div>
                  <strong>
                    {o.skills.length ? o.skills.map((s) => `${ix.skill.get(s.skillId)?.name.ko} Lv${s.level}`).join(" + ") : "스킬 무관"}
                  </strong>{" "}
                  <span className="muted">이상 · {slotsLabel(o.slots)}</span>
                </div>
                <div className="small">
                  나오는 곳: {o.rarities.map((x) => `R${x.rarity} (틀 ${x.templates}개)`).join(", ")}
                  <span className="muted"> · 남는 슬롯 {o.hit.spareSlots}</span>
                </div>
                <div className="small muted">
                  방어구: {ARMOR_PARTS.map((p) => `${PART_LABEL[p]} ${ix.armor.get(o.hit.build.armor[p]!.pieceId)?.name.ko}`).join(", ")}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

// ---------------- 새 호석 판정 ----------------

function JudgePanel({ ix, profile, targets, update }: { ix: GameIndex; profile: Profile; targets: Target[]; update: Props["update"] }) {
  const job = useJob<{ talisman: OwnedTalisman; verdicts: { target: Target; verdict: Verdict }[] }>();
  const [added, setAdded] = useState(false);
  const usable = targets.filter(usableTarget);
  const r = job.result;
  const rarities = r ? possibleRarities(ix.pool, r.talisman) : [];
  const VERDICT = { better: "더 좋아요", same: "지금 최선과 같아요", worse: "못 미쳐요" } as const;
  return (
    <section className="panel" aria-label="새 호석 판정">
      <h2>새 호석 판정</h2>
      <p className="muted small">방금 감정한 호석을 넣으면, 목표 빌드마다 지금 가진 호석의 최선보다 나은지 알려줘요.</p>
      {usable.length === 0 ? (
        <p className="note">원하는 스킬이 있는 목표가 없어요. 위 목표 빌드에서 스킬을 넣으세요.</p>
      ) : (
        <TalismanQuickAdd
          ix={ix}
          keep
          submitLabel={job.busy ? "판정 중…" : "판정하기"}
          onAdd={(talisman) => {
            setAdded(false);
            void job.run(async () => {
              const c = getSearchClient(ix.data);
              const verdicts = [];
              for (const target of usable) verdicts.push({ target, verdict: await c.run("judge", targetInput(ix, target, profile), { talisman }) });
              return { talisman, verdicts };
            });
          }}
        />
      )}
      {job.error && <p className="problems">{job.error}</p>}
      {r && (
        <div className="judge">
          <p className="small">
            {talismanLabel(r.talisman, ix)}{" "}
            <span className="muted">{rarities.length ? `· 생성표: R${rarities.join("·R")}` : "· 생성표에 없는 조합"}</span>
          </p>
          <ul>
            {r.verdicts.map(({ target, verdict }) => (
              <li key={target.id} className={verdict.verdict}>
                <strong>{target.name}</strong>: {VERDICT[verdict.verdict]}{" "}
                <span className="muted small">
                  (지금 {outcomeText(verdict.current)} → 이 호석 {outcomeText(verdict.withNew)})
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={added}
            onClick={() => {
              update((p) => ({ ...p, talismans: [...p.talismans, r.talisman] }));
              setAdded(true);
            }}
          >
            {added ? "내 호석에 넣었어요" : "내 호석에 넣기"}
          </button>
        </div>
      )}
    </section>
  );
}

// ---------------- 호석 정리 ----------------

function CleanupPanel({ ix, profile }: { ix: GameIndex; profile: Profile }) {
  const [open, setOpen] = useState(false);
  const dominated = useMemo(() => dominatedTalismans(profile.talismans), [profile.talismans]);
  const impossible = useMemo(
    () =>
      profile.talismans
        .map((t, index) => ({ t, index, rarities: possibleRarities(ix.pool, t) }))
        .filter((x) => !x.rarities.includes(x.t.rarity)),
    [profile.talismans, ix],
  );
  const where = (t: OwnedTalisman) => (t.box !== undefined ? `상자 ${t.box}번` : "직접 입력");
  return (
    <section className="panel" aria-label="호석 정리">
      <div className="panel-head">
        <h2>호석 정리</h2>
        {dominated.length > 0 && (
          <button type="button" className="ghost" onClick={() => setOpen((o) => !o)}>
            {open ? "접기" : "목록 보기"}
          </button>
        )}
      </div>
      <p className="small">
        다른 호석에 완전히 밀리는 호석 <strong>{dominated.length}개</strong>
        {dominated.some((d) => d.duplicate) && <span className="muted"> (그중 완전히 같은 호석 {dominated.filter((d) => d.duplicate).length}개)</span>}
        <span className="muted"> — 스킬·레벨·슬롯이 모두 같거나 낮아서, 어떤 빌드에서도 대신 쓸 호석이 있어요. 즐겨찾기한 호석은 중복일 때 남겨요.</span>
      </p>
      {open && (
        <ul className="cleanup-list">
          {dominated.map((d) => (
            <li key={d.index}>
              <div>
                {talismanLabel(profile.talismans[d.index], ix)} <span className="muted small">{where(profile.talismans[d.index])}</span>
              </div>
              <div className="small muted">
                {d.duplicate ? "같은 호석" : "대신"}: {talismanLabel(profile.talismans[d.by], ix)} ({where(profile.talismans[d.by])})
              </div>
            </li>
          ))}
        </ul>
      )}
      {impossible.length > 0 && (
        <>
          <h3>생성표와 맞지 않는 호석 {impossible.length}개</h3>
          <p className="muted small">직접 입력하다 틀렸을 수 있어요. 나의 장비에서 확인해 주세요.</p>
          <ul className="cleanup-list">
            {impossible.map(({ t, index, rarities }) => (
              <li key={index}>
                {talismanLabel(t, ix)}{" "}
                <span className="muted small">{rarities.length ? `R${rarities.join("·R")} 에서 나오는 조합` : "나올 수 없는 조합"} · {where(t)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
