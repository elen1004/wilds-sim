import { useMemo, useState } from "react";
import type { ArmorPart, Decoration, Sharpness, WeaponKind } from "../data/schema.ts";
import { ARMOR_PARTS } from "../data/schema.ts";
import { talismanKey } from "../data/talismans.ts";
import type { OwnedTalisman, SlotKind } from "../data/talismans.ts";
import { armorSlots, emptyBuild, PART_LABEL, summarize } from "../core/build.ts";
import type { Build, BuildSummary, DecoList, GameIndex } from "../core/build.ts";
import type { OwnedArtian, Profile } from "../core/profile.ts";
import { artianLabel } from "../core/profile.ts";
import { RES_KEYS, RES_KO, resistOfSummary } from "../core/resist.ts";
import { DamagePanel, resolveWeapon } from "./Damage.tsx";
import { Picker } from "./Picker.tsx";
import type { PickerItem } from "./Picker.tsx";
import { SPECIAL_LABEL, slotMark, slotsText, talismanLabel, WEAPON_KIND_LABEL } from "./labels.ts";
import { SavedBuildsPanel } from "./SavedBuilds.tsx";
import { usePersistentState } from "./usePersistentState.ts";

type SlotSpec = { kind: SlotKind; size: number };

export const BUILD_KEY = "wildssim.build.v1";

type ProfileProps = { profile: Profile; updateProfile: (fn: (p: Profile) => Profile) => void; goInventory: () => void };

/**
 * 프로필에서 오는 값을 빌드에 반영한다: 아티아 무기의 기본형·시리즈·그룹 스킬, 방어구 한계돌파.
 * 저장된 빌드에는 고른 것만 두고 수치는 늘 프로필 쪽을 따른다.
 */
/** 빌더 무기 목록에서 고른 무기종 (탐색 탭의 무기 순위에서 빌더로 보낼 때도 맞춘다) */
export const WEAPON_KIND_KEY = "wildssim.weaponKind.v1";

export function applyProfile(build: Build, profile: Profile): Build {
  const b = structuredClone(build);
  const artian = b.artianUid ? profile.artian.find((a) => a.uid === b.artianUid) : undefined;
  if (artian) {
    b.weaponId = artian.weaponId;
    b.weaponBonus = { set: artian.setSkill, group: artian.groupSkill };
  }
  const transcended = new Set(profile.transcended);
  for (const eq of Object.values(b.armor)) if (eq) eq.transcended = transcended.has(eq.pieceId);
  return b;
}

export function Builder({ ix, profile, updateProfile, goInventory }: { ix: GameIndex } & ProfileProps) {
  const [build, setBuild] = usePersistentState<Build>(BUILD_KEY, emptyBuild);
  const [weaponKind, setWeaponKind] = usePersistentState<WeaponKind>(WEAPON_KIND_KEY, () => "great-sword");
  const effective = useMemo(() => applyProfile(build, profile), [build, profile]);
  const summary = useMemo(() => summarize(effective, ix), [effective, ix]);
  const artian = build.artianUid ? profile.artian.find((a) => a.uid === build.artianUid) : undefined;
  const weaponForDamage = useMemo(() => resolveWeapon(ix, effective.weaponId, effective.artianUid, profile), [ix, effective, profile]);

  const update = (fn: (b: Build) => Build) => setBuild((b) => fn(structuredClone(b)));

  return (
    <div className="builder">
      <section className="panel equipment" aria-label="장비">
        <div className="panel-head">
          <h2>장비</h2>
          <button type="button" className="ghost" onClick={() => setBuild(emptyBuild())}>
            모두 비우기
          </button>
        </div>
        <WeaponRow ix={ix} build={effective} kind={weaponKind} setKind={setWeaponKind} update={update} profile={profile} artian={artian} goInventory={goInventory} />
        {ARMOR_PARTS.map((part) => (
          <ArmorRow key={part} part={part} ix={ix} build={effective} update={update} updateProfile={updateProfile} />
        ))}
        <TalismanRow ix={ix} build={build} update={update} talismans={profile.talismans} goInventory={goInventory} />
      </section>
      <div className="side">
        <SavedBuildsPanel
          ix={ix}
          profile={profile}
          build={build}
          onLoad={(b) => {
            setBuild(structuredClone(b));
            const kind = b.weaponId !== null ? ix.weapon.get(b.weaponId)?.kind : undefined;
            if (kind) setWeaponKind(kind);
          }}
        />
        <DamagePanel ix={ix} summary={summary} weapon={weaponForDamage} />
        <SummaryPanel ix={ix} summary={summary} />
      </div>
    </div>
  );
}

// ---------------- 장식주 ----------------

function useDecoItems(ix: GameIndex) {
  return useMemo(() => {
    const cache = new Map<string, PickerItem<number>[]>();
    return (kind: SlotKind, size: number) => {
      const key = `${kind}${size}`;
      let items = cache.get(key);
      if (!items) {
        items = ix.data.decorations
          .filter((d) => d.kind === kind && d.slot <= size)
          .sort((a, b) => b.slot - a.slot || a.name.ko.localeCompare(b.name.ko, "ko"))
          .map((d) => ({ key: d.id, label: d.name.ko, detail: decoSkills(d, ix), search: d.name.en }));
        cache.set(key, items);
      }
      return items;
    };
  }, [ix]);
}

function decoSkills(d: Decoration, ix: GameIndex) {
  return d.skills.map((s) => `${ix.skill.get(s.skillId)?.name.ko} Lv${s.level}`).join(", ");
}

function DecoSlots({ ix, slots, decos, onChange }: { ix: GameIndex; slots: SlotSpec[]; decos: DecoList; onChange: (d: DecoList) => void }) {
  const itemsFor = useDecoItems(ix);
  if (!slots.length) return <div className="slots empty">슬롯 없음</div>;
  return (
    <div className="slots">
      {slots.map((slot, i) => (
        <div className="slot" key={i}>
          <span className={`slot-mark ${slot.kind}`} title={`${slot.kind === "weapon" ? "무기" : "방어구"} 슬롯 Lv${slot.size}`}>
            {slot.kind === "weapon" ? "무" : ""}
            {slotMark(slot.size)}
          </span>
          <Picker
            items={itemsFor(slot.kind, slot.size)}
            value={decos[i] ?? null}
            placeholder="장식주"
            ariaLabel={`슬롯 ${i + 1} 장식주`}
            onChange={(id) => {
              const next = slots.map((_, j) => decos[j] ?? null);
              next[i] = id;
              onChange(next);
            }}
          />
        </div>
      ))}
    </div>
  );
}

// ---------------- 무기 ----------------

type RowProps = { ix: GameIndex; build: Build; update: (fn: (b: Build) => Build) => void };

function WeaponRow({
  ix, build, kind, setKind, update, profile, artian, goInventory,
}: RowProps & { kind: WeaponKind; setKind: (k: WeaponKind) => void; profile: Profile; artian: OwnedArtian | undefined; goInventory: () => void }) {
  const weapon = build.weaponId !== null ? ix.weapon.get(build.weaponId) : undefined;
  // 키: 일반 무기 "w:id", 내 아티아 무기 "a:uid"
  const items = useMemo(() => {
    const mine = profile.artian
      .filter((a) => ix.weapon.get(a.weaponId)?.kind === kind)
      .map((a) => ({
        key: `a:${a.uid}`,
        label: `★ ${artianLabel(a, ix)}`,
        detail: `내 아티아 · 공격 ${a.attack ?? "?"}${a.affinity ? ` 회심 ${a.affinity}%` : ""}${a.element ? ` ${SPECIAL_LABEL[a.element.type] ?? a.element.type}${a.element.value}` : ""}`,
        search: "내 아티아 고마",
      }));
    const all = ix.data.weapons
      .filter((w) => w.kind === kind)
      .sort((a, b) => b.rarity - a.rarity || Number(b.artianR8) - Number(a.artianR8) || b.attack - a.attack)
      .map((w) => ({
        key: `w:${w.id}`,
        label: w.name.ko + (w.gogmaArtian ? " (고마 아티아 기본형)" : ""),
        detail: w.artianR8
          ? "③③③ · 수치는 내 장비에서 입력"
          : `R${w.rarity} · 공격 ${w.attack}${w.affinity ? ` 회심 ${w.affinity}%` : ""}${w.specials.map((s) => ` ${SPECIAL_LABEL[s.type] ?? s.type}${s.value * 10}`).join("")} · ${slotsText(w.slots)}`,
        search: `${w.name.en}${w.gogmaArtian ? " 고마 아티아 gogma artian" : ""}`,
      }));
    return [...mine, ...all];
  }, [ix, kind, profile.artian]);
  const bonusItems = useMemo(() => {
    const of = (k: "set" | "group") =>
      ix.data.skills
        .filter((s) => s.kind === k && ix.bonus.has(s.id))
        .sort((a, b) => a.name.ko.localeCompare(b.name.ko, "ko"))
        .map((s) => ({ key: s.id, label: s.name.ko, search: s.name.en }));
    return { set: of("set"), group: of("group") };
  }, [ix]);
  const setBonus = (k: "set" | "group", id: number | null) =>
    update((b) => {
      b.weaponBonus = { set: null, group: null, ...b.weaponBonus, [k]: id };
      return b;
    });
  const value = artian ? `a:${artian.uid}` : build.weaponId !== null ? `w:${build.weaponId}` : null;
  const choose = (key: string | null) =>
    update((b) => {
      const before = b.weaponId !== null ? ix.weapon.get(b.weaponId) : undefined;
      const mine = key?.startsWith("a:") ? profile.artian.find((a) => `a:${a.uid}` === key) : undefined;
      const afterId = mine ? mine.weaponId : key ? Number(key.slice(2)) : null;
      const after = afterId !== null ? ix.weapon.get(afterId) : undefined;
      // 슬롯이 같은 아티아끼리 바꾸면 장식주는 유지
      const keepDecos = before && after && (before.gogmaArtian || before.artianR8) && (after.gogmaArtian || after.artianR8);
      b.weaponId = afterId;
      if (mine) b.artianUid = mine.uid;
      else delete b.artianUid;
      if (!keepDecos) b.weaponDecorations = [];
      if (mine || !after?.gogmaArtian || !before?.gogmaArtian) delete b.weaponBonus;
      return b;
    });
  return (
    <div className="row">
      <div className="row-label">무기</div>
      <div className="row-body">
        <div className="row-pickers">
          <select aria-label="무기 종류" value={kind} onChange={(e) => setKind(e.target.value as WeaponKind)}>
            {(Object.keys(WEAPON_KIND_LABEL) as WeaponKind[]).map((k) => (
              <option key={k} value={k}>
                {WEAPON_KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <Picker items={items} value={value} placeholder="무기 검색 (★ = 내 아티아 무기)" onChange={choose} />
        </div>
        {weapon && (
          <>
            <div className="stats">
              {artian ? (
                <>
                  <span>공격 {artian.attack ?? "?"}</span>
                  <span>회심 {artian.affinity ?? 0}%</span>
                  {artian.element && (
                    <span>
                      {SPECIAL_LABEL[artian.element.type] ?? artian.element.type} {artian.element.value}
                    </span>
                  )}
                  <span>내 장비에 적은 최종값</span>
                </>
              ) : weapon.artianR8 ? (
                <span>R8 아티아 · 공격력·속성은 내 장비에 아티아 무기로 넣으면 보여요</span>
              ) : (
                <>
                  <span title={`배율 적용 표기 ${weapon.attackDisplay}`}>공격 {weapon.attack}</span>
                  <span>회심 {weapon.affinity}%</span>
                  {weapon.specials.map((s, i) => (
                    <span key={i}>
                      {SPECIAL_LABEL[s.type] ?? s.type} {s.value * 10}
                      {s.hidden ? " (숨김)" : ""}
                    </span>
                  ))}
                  {weapon.defenseBonus > 0 && <span>방어 +{weapon.defenseBonus}</span>}
                  {weapon.gogmaArtian && <span>기본형 값 · 속성·강화 보너스 미반영</span>}
                </>
              )}
              <span>{weapon.skills.map((s) => `${ix.skill.get(s.skillId)?.name.ko} Lv${s.level}`).join(", ")}</span>
            </div>
            {weapon.gogmaArtian &&
              (artian ? (
                <div className="stats">
                  {[["set", artian.setSkill], ["group", artian.groupSkill]].map(([k, id]) => (
                    <span key={k} className={`tag ${k}`}>
                      {k === "set" ? "시리즈" : "그룹"} {id !== null ? ix.skill.get(id as number)?.name.ko : "미입력"}
                    </span>
                  ))}
                  <button type="button" className="link" onClick={goInventory}>
                    내 장비에서 바꾸기
                  </button>
                </div>
              ) : (
                <div className="row-pickers gogma">
                  <span className="tag set">시리즈</span>
                  <Picker items={bonusItems.set} value={build.weaponBonus?.set ?? null} placeholder="무기에 붙은 시리즈 스킬" onChange={(id) => setBonus("set", id)} />
                  <span className="tag group">그룹</span>
                  <Picker items={bonusItems.group} value={build.weaponBonus?.group ?? null} placeholder="무기에 붙은 그룹 스킬" onChange={(id) => setBonus("group", id)} />
                </div>
              ))}
            {weapon.sharpness && !artian && <SharpnessBar s={weapon.sharpness} />}
            <DecoSlots
              ix={ix}
              slots={weapon.slots.map((size) => ({ kind: "weapon", size }))}
              decos={build.weaponDecorations}
              onChange={(d) =>
                update((b) => {
                  b.weaponDecorations = d;
                  return b;
                })
              }
            />
          </>
        )}
      </div>
    </div>
  );
}

const SHARP_COLORS: [keyof Sharpness, string][] = [
  ["red", "#d9453b"], ["orange", "#e8893a"], ["yellow", "#e7cf3d"], ["green", "#5fbf4a"],
  ["blue", "#3d7fe0"], ["white", "#f2f2f2"], ["purple", "#a35ad8"],
];

function SharpnessBar({ s }: { s: Sharpness }) {
  const total = SHARP_COLORS.reduce((n, [k]) => n + s[k], 0) || 1;
  return (
    <div className="sharpness" title={SHARP_COLORS.map(([k]) => `${k} ${s[k]}`).join(" / ")}>
      {SHARP_COLORS.filter(([k]) => s[k] > 0).map(([k, color]) => (
        <span key={k} style={{ width: `${(s[k] / total) * 100}%`, background: color }} />
      ))}
    </div>
  );
}

// ---------------- 방어구 ----------------

function ArmorRow({ part, ix, build, update, updateProfile }: RowProps & { part: ArmorPart; updateProfile: ProfileProps["updateProfile"] }) {
  const eq = build.armor[part];
  const piece = eq ? ix.armor.get(eq.pieceId) : undefined;
  const items = useMemo(
    () =>
      ix.data.armor
        .filter((a) => a.part === part)
        .sort((a, b) => b.rarity - a.rarity || a.name.ko.localeCompare(b.name.ko, "ko"))
        .map((a) => ({
          key: a.id,
          label: a.name.ko,
          detail: `R${a.rarity} · ${slotsText(a.slots)}${a.transcendSlots ? `→${slotsText(a.transcendSlots)}` : ""} · ${a.skills
            .map((s) => `${ix.skill.get(s.skillId)?.name.ko}${s.level}`)
            .join(" ")}`,
          search: `${a.name.en} ${a.skills.map((s) => ix.skill.get(s.skillId)?.name.ko).join(" ")}`,
        })),
    [ix, part],
  );
  return (
    <div className="row">
      <div className="row-label">{PART_LABEL[part]}</div>
      <div className="row-body">
        <div className="row-pickers">
          <Picker
            items={items}
            value={eq?.pieceId ?? null}
            placeholder={`${PART_LABEL[part]} 방어구 검색 (이름·스킬, 초성 가능)`}
            onChange={(id) =>
              update((b) => {
                if (id === null) delete b.armor[part];
                else {
                  // 한계돌파 여부는 프로필을 따른다 (applyProfile)
                  b.armor[part] = { pieceId: id, transcended: false, decorations: [] };
                }
                return b;
              })
            }
          />
          {piece?.transcendSlots && (
            <label className="toggle" title="이 헌터의 장비에 저장돼요 (내 장비 > 한계돌파)">
              <input
                type="checkbox"
                checked={eq!.transcended}
                onChange={(e) => {
                  const on = e.target.checked;
                  updateProfile((p) => ({
                    ...p,
                    transcended: on ? [...new Set([...p.transcended, piece.id])].sort((a, b) => a - b) : p.transcended.filter((x) => x !== piece.id),
                  }));
                }}
              />
              한계돌파
            </label>
          )}
        </div>
        {piece && eq && (
          <>
            <div className="stats">
              <span>R{piece.rarity}</span>
              <span>방어 {piece.defense.base}~{piece.defense.max}</span>
              <span>{piece.skills.map((s) => `${ix.skill.get(s.skillId)?.name.ko} Lv${s.level}`).join(", ") || "스킬 없음"}</span>
              {piece.bonusSkills.map((id) => {
                const s = ix.skill.get(id);
                return (
                  <span key={id} className={`tag ${s?.kind === "group" ? "group" : "set"}`}>
                    {s?.name.ko}
                  </span>
                );
              })}
            </div>
            <DecoSlots
              ix={ix}
              slots={armorSlots(piece, eq.transcended).map((size) => ({ kind: "armor", size }))}
              decos={eq.decorations}
              onChange={(d) =>
                update((b) => {
                  b.armor[part]!.decorations = d;
                  return b;
                })
              }
            />
          </>
        )}
      </div>
    </div>
  );
}

// ---------------- 호석 ----------------

function TalismanRow({
  ix, build, update, talismans, goInventory,
}: RowProps & { talismans: OwnedTalisman[]; goInventory: () => void }) {
  const [tab, setTab] = useState<"owned" | "crafted">(build.talisman?.kind === "crafted" ? "crafted" : "owned");

  const ownedItems = useMemo(() => {
    const groups = new Map<string, { t: OwnedTalisman; count: number }>();
    for (const t of talismans) {
      const key = talismanKey(t);
      const g = groups.get(key);
      if (g) g.count++;
      else groups.set(key, { t, count: 1 });
    }
    return [...groups.entries()]
      .sort(([, a], [, b]) => b.t.rarity - a.t.rarity)
      .map(([key, { t, count }]) => ({ key, label: talismanLabel(t, ix) + (count > 1 ? `  ×${count}` : ""), detail: t.favorite ? "★" : undefined }));
  }, [talismans, ix]);
  const byKey = useMemo(() => new Map(talismans.map((t) => [talismanKey(t), t])), [talismans]);

  const craftedItems = useMemo(
    () =>
      ix.data.charms
        .slice()
        .sort((a, b) => a.name.ko.localeCompare(b.name.ko, "ko"))
        .map((c) => ({
          key: c.id,
          label: c.name.ko,
          detail: c.skills.map((s) => `${ix.skill.get(s.skillId)?.name.ko} Lv${s.level}`).join(", "),
        })),
    [ix],
  );

  const t = build.talisman;
  return (
    <div className="row">
      <div className="row-label">호석</div>
      <div className="row-body">
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "owned"} onClick={() => setTab("owned")}>
            내 감정 호석 ({talismans.length})
          </button>
          <button type="button" role="tab" aria-selected={tab === "crafted"} onClick={() => setTab("crafted")}>
            제작 호석
          </button>
          <button type="button" className="link file-button" onClick={goInventory}>
            호석 넣기·가져오기
          </button>
        </div>
        {tab === "owned" ? (
          talismans.length === 0 ? (
            <div className="note">이 헌터의 호석이 아직 없어요. 내 장비에서 talismans.json 을 가져오거나 직접 넣어 주세요.</div>
          ) : (
            <Picker
              items={ownedItems}
              value={t?.kind === "owned" ? talismanKey(t.talisman) : null}
              placeholder="내 호석 검색 (스킬 이름, 초성 가능)"
              onChange={(key) =>
                update((b) => {
                  b.talisman = key === null ? null : { kind: "owned", talisman: byKey.get(key)!, decorations: [] };
                  return b;
                })
              }
            />
          )
        ) : (
          <Picker
            items={craftedItems}
            value={t?.kind === "crafted" ? t.charmId : null}
            placeholder="제작 호석 검색"
            onChange={(id) =>
              update((b) => {
                b.talisman = id === null ? null : { kind: "crafted", charmId: id };
                return b;
              })
            }
          />
        )}
        {t?.kind === "owned" && (
          <DecoSlots
            ix={ix}
            slots={t.talisman.slots}
            decos={t.decorations}
            onChange={(d) =>
              update((b) => {
                if (b.talisman?.kind === "owned") b.talisman.decorations = d;
                return b;
              })
            }
          />
        )}
      </div>
    </div>
  );
}

// ---------------- 결과 ----------------

function SummaryPanel({ ix, summary }: { ix: GameIndex; summary: BuildSummary }) {
  const res = useMemo(() => resistOfSummary(ix, summary), [ix, summary]);
  return (
    <section className="panel summary" aria-label="발동 스킬">
      <h2>발동 스킬</h2>
      {summary.problems.length > 0 && (
        <ul className="problems">
          {summary.problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
      {summary.skills.length === 0 && summary.bonuses.length === 0 ? (
        <p className="note">장비를 고르면 여기에 스킬이 합산돼요.</p>
      ) : (
        <table className="skills">
          <tbody>
            {summary.skills.map((s) => {
              const skill = ix.skill.get(s.skillId)!;
              return (
                <tr key={s.skillId} title={s.sources.map((x) => `${x.label} +${x.points}`).join("\n")}>
                  <td className="name">
                    {skill.name.ko}
                    <span className={`kind ${s.kind}`}>{s.kind === "weapon" ? "무기" : "방어구"}</span>
                  </td>
                  <td className="pips" aria-label={`레벨 ${s.level} / ${s.maxLevel}`}>
                    {Array.from({ length: s.maxLevel }, (_, i) => (
                      <span key={i} className={i < s.level ? "on" : ""} />
                    ))}
                  </td>
                  <td className="lv">
                    Lv{s.level}
                    {s.points > s.maxLevel && <span className="over"> (+{s.points - s.maxLevel} 낭비)</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {summary.bonuses.length > 0 && (
        <>
          <h3>시리즈 · 그룹 스킬</h3>
          <ul className="bonuses">
            {summary.bonuses.map((b) => {
              const skill = ix.skill.get(b.skillId)!;
              const rank = skill.ranks.find((r) => r.level === b.level);
              return (
                <li key={b.skillId} className={b.level ? "on" : "off"} title={b.contributors.join(", ")}>
                  <span className={`tag ${b.kind}`}>{b.kind === "set" ? "시리즈" : "그룹"}</span>
                  <strong>{skill.name.ko}</strong> {b.pieces}부위
                  {b.level ? ` → ${rank?.name?.ko ?? "Lv" + b.level}` : ""}
                  {b.nextAt !== null && <span className="muted"> (다음 단계 {b.nextAt}부위)</span>}
                  {rank && b.level > 0 && <div className="muted small">{rank.description.ko}</div>}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <h3>방어</h3>
      <div className="stats">
        <span>
          방어력 {summary.defense.base} (최대 강화 {summary.defense.max})
        </span>
        {RES_KEYS.map((k) => (
          <span key={k} title={`방어구 ${summary.resistances[k]} + 스킬 ${res.fromSkills[k]}`}>
            {RES_KO[k]} {res.total[k]}
            {res.fromSkills[k] > 0 && <span className="muted small"> (+{res.fromSkills[k]})</span>}
          </span>
        ))}
      </div>
      <p className="muted small">
        내성은 방어구 + 내성 스킬 + 방어 스킬(괄호 안이 스킬 몫)이에요. 방어력은 방어구 값 그대로이고, 한계돌파·방어 스킬로 오르는 몫과 조건부로 오르는 내성(파의룡의 수호 등)은 넣지 않았어요.
      </p>
    </section>
  );
}
