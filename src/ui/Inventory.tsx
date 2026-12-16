import { useMemo, useState } from "react";
import type { ChangeEvent } from "react";
import type { GameIndex } from "../core/build.ts";
import { PART_LABEL } from "../core/build.ts";
import type { ElementType, OwnedArtian, Profile } from "../core/profile.ts";
import { ELEMENT_TYPES, artianLabel, newArtian } from "../core/profile.ts";
import { importTalismanExport, talismanKey } from "../data/talismans.ts";
import { importEquipment } from "../data/equipImport.ts";
import type { OwnedTalisman, SlotKind } from "../data/talismans.ts";
import { WEAPON_KIND_KO } from "../data/schema.ts";
import { Picker } from "./Picker.tsx";
import { SPECIAL_LABEL, slotMark, slotsText, talismanLabel } from "./labels.ts";
import { matches } from "./search.ts";
import { possibleRarities } from "../core/talismanPool.ts";

type Props = { ix: GameIndex; profile: Profile; update: (fn: (p: Profile) => Profile) => void };

/** 헌터 한 명의 장비: 감정 호석, 아티아 무기, 한계돌파 */
export function Inventory(props: Props) {
  return (
    <div className="inventory">
      <TalismanSection {...props} />
      <ArtianSection {...props} />
      <TranscendSection {...props} />
    </div>
  );
}

// ---------------- 감정 호석 ----------------

function TalismanSection({ ix, profile, update }: Props) {
  const [message, setMessage] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(50);
  const manual = profile.talismans.filter((t) => t.box === undefined).length;

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      const result = importTalismanExport(raw, ix.data.skills);
      // version 2 파일이면 아티아 무기·한계돌파도 (내보내기 스크립트가 예전 것이면 null)
      const equip = importEquipment(raw, ix.data, profile.artian);
      // 게임 장비 상자 내용으로 바꾸되, 직접 입력한 것(상자 번호 없음)은 남긴다
      update((p) => ({
        ...p,
        talismans: [...result.talismans, ...p.talismans.filter((t) => t.box === undefined)],
        ...(equip ? { artian: [...equip.artian, ...p.artian.filter((a) => a.box === undefined)], transcended: equip.transcended } : {}),
      }));
      const errors = result.problems.filter((x) => x.severity === "error").length;
      const parts = [`감정 호석 ${result.talismans.length}개${errors ? ` (읽지 못한 호석 ${errors}개)` : ""}`];
      if (equip) parts.push(`아티아 무기 ${equip.artian.length}개`, `한계돌파 방어구 ${equip.transcended.length}부위`);
      const notes = equip?.problems.map((x) => x.message) ?? [];
      setMessage(
        `${parts.join(", ")}를 가져왔어요${manual ? `. 직접 입력한 호석 ${manual}개는 그대로 뒀어요` : ""}.` +
          (equip ? "" : " (무기·한계돌파도 가져오려면 새 내보내기 스크립트로 다시 내보내 주세요.)") +
          (notes.length ? ` 확인할 것: ${notes.slice(0, 3).join(" / ")}${notes.length > 3 ? ` 외 ${notes.length - 3}건` : ""}` : ""),
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const list = useMemo(() => {
    const rows = profile.talismans.map((t, index) => ({ t, index, label: talismanLabel(t, ix) }));
    const filtered = query.trim() ? rows.filter((r) => matches(query, r.label)) : rows;
    // 직접 입력한 것(최근 것부터) → 레어도 높은 순
    return filtered.sort((a, b) => {
      const am = a.t.box === undefined, bm = b.t.box === undefined;
      if (am !== bm) return am ? -1 : 1;
      if (am) return b.index - a.index;
      return b.t.rarity - a.t.rarity || (a.t.box ?? 0) - (b.t.box ?? 0);
    });
  }, [profile.talismans, query, ix]);

  const remove = (index: number) => update((p) => ({ ...p, talismans: p.talismans.filter((_, i) => i !== index) }));

  return (
    <section className="panel" aria-label="감정 호석">
      <div className="panel-head">
        <h2>감정 호석 <span className="muted small">{profile.talismans.length}개</span></h2>
        <label className="file-button" title="PC: 게임에서 내보낸 reframework/data/WildsSim/talismans.json">
          talismans.json 가져오기
          <input type="file" accept=".json,application/json" onChange={onFile} hidden />
        </label>
      </div>
      {message && <div className="note">{message}</div>}
      <TalismanQuickAdd ix={ix} onAdd={(t) => update((p) => ({ ...p, talismans: [...p.talismans, t] }))} />
      {profile.talismans.length > 0 && (
        <>
          <input
            className="search"
            type="search"
            placeholder="목록 검색 (스킬 이름, 초성 가능)"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShown(50);
            }}
          />
          <ul className="talisman-list">
            {list.slice(0, shown).map(({ t, index, label }) => (
              <li key={`${index}-${talismanKey(t)}`}>
                <span>
                  {t.favorite && <span className="fav">★ </span>}
                  {label}
                </span>
                <span className="muted small">{t.box !== undefined ? `상자 ${t.box}번` : "직접 입력"}</span>
                <button
                  type="button"
                  className="ghost icon"
                  aria-label={`${label} 지우기`}
                  onClick={() => {
                    if (t.box === undefined || confirm("게임에서 가져온 호석이에요. 목록에서 지울까요? (다시 가져오면 돌아와요)")) remove(index);
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          {list.length > shown && (
            <button type="button" className="ghost" onClick={() => setShown((n) => n + 100)}>
              더 보기 ({list.length - shown}개 남음)
            </button>
          )}
        </>
      )}
    </section>
  );
}

type Row = { skillId: number | null; level: number };
const emptyRows = (): Row[] => [{ skillId: null, level: 1 }, { skillId: null, level: 1 }, { skillId: null, level: 1 }];
const SLOT_CHOICES: { kind: SlotKind; size: number }[] = [1, 2, 3].flatMap((size) => [{ kind: "armor" as const, size }, { kind: "weapon" as const, size }]);

/**
 * 감정할 때마다 폰으로 바로 넣는 입력 칸: 레어도 → 스킬·레벨 → 슬롯 → 추가.
 * 호석 탭의 "새 호석 판정"에서도 쓴다 (submitLabel, keep).
 */
export function TalismanQuickAdd({
  ix,
  onAdd,
  submitLabel = "호석 추가",
  keep = false,
}: {
  ix: GameIndex;
  onAdd: (t: OwnedTalisman) => void;
  submitLabel?: string;
  /** 누른 뒤에도 입력을 지우지 않음 */
  keep?: boolean;
}) {
  const [rarity, setRarity] = useState(8);
  const [rows, setRows] = useState<Row[]>(emptyRows);
  const [slots, setSlots] = useState<{ kind: SlotKind; size: number }[]>([]);
  const [round, setRound] = useState(0); // 추가할 때마다 바꿔서 첫 스킬 칸에 다시 커서

  const skillItems = useMemo(
    () =>
      ix.data.skills
        .filter((s) => s.kind === "armor" || s.kind === "weapon")
        .sort((a, b) => a.name.ko.localeCompare(b.name.ko, "ko"))
        .map((s) => ({ key: s.id, label: s.name.ko, detail: `${s.kind === "weapon" ? "무기" : "방어구"} · 최대 Lv${s.maxLevel}`, search: s.name.en })),
    [ix],
  );

  const chosen = rows.filter((r): r is { skillId: number; level: number } => r.skillId !== null);
  const warnings: string[] = [];
  if (new Set(chosen.map((r) => r.skillId)).size < chosen.length) warnings.push("같은 스킬이 두 번 들어갔어요");
  for (const r of chosen) {
    const s = ix.skill.get(r.skillId)!;
    if (r.level > s.maxLevel) warnings.push(`${s.name.ko}는 최대 Lv${s.maxLevel}`);
  }
  // 감정 호석 생성표와 대조 (입력 실수 찾기). 경고만 하고 추가는 막지 않는다
  if (chosen.length > 0 && warnings.length === 0) {
    const rarities = possibleRarities(ix.pool, { skills: chosen, slots });
    if (rarities.length === 0) warnings.push("감정 호석 생성표에 없는 조합이에요. 스킬·레벨·슬롯을 다시 확인해 주세요");
    else if (!rarities.includes(rarity)) warnings.push(`이 조합은 R${rarities.join("·R")} 에서 나와요. 레어도를 확인해 주세요`);
  }

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => {
    onAdd({
      rarity,
      favorite: false,
      skills: chosen.map((r) => ({ skillId: r.skillId, level: r.level })),
      slots: [...slots].sort((a, b) => b.size - a.size || (a.kind === "weapon" ? -1 : 1)),
    });
    if (keep) return;
    setRows(emptyRows());
    setSlots([]);
    setRound((n) => n + 1);
  };

  return (
    <div className="quick-add" aria-label="호석 직접 입력">
      <div className="quick-line">
        <span className="quick-label">레어도</span>
        <div className="choice">
          {[5, 6, 7, 8].map((r) => (
            <button key={r} type="button" aria-pressed={rarity === r} onClick={() => setRarity(r)}>
              R{r}
            </button>
          ))}
        </div>
      </div>
      {rows.map((row, i) => {
        const skill = row.skillId !== null ? ix.skill.get(row.skillId) : undefined;
        const max = Math.min(skill?.maxLevel ?? 3, 5);
        return (
          <div className="quick-line" key={`${round}-${i}`}>
            <span className="quick-label">스킬 {i + 1}</span>
            <Picker
              items={skillItems}
              value={row.skillId}
              placeholder={i === 0 ? "스킬 이름 (초성 가능: ㄱㄱ → 공격)" : "스킬 (없으면 비워 두기)"}
              ariaLabel={`스킬 ${i + 1}`}
              autoFocus={i === 0 && round > 0}
              onChange={(id) => setRow(i, { skillId: id, level: 1 })}
            />
            <div className="choice">
              {Array.from({ length: max }, (_, k) => k + 1).map((lv) => (
                <button key={lv} type="button" aria-pressed={row.level === lv} disabled={row.skillId === null} onClick={() => setRow(i, { level: lv })}>
                  Lv{lv}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <div className="quick-line">
        <span className="quick-label">슬롯</span>
        <div className="choice wrap">
          {SLOT_CHOICES.map((c) => (
            <button
              key={`${c.kind}${c.size}`}
              type="button"
              className={c.kind}
              disabled={slots.length >= 3}
              onClick={() => setSlots((s) => [...s, c])}
            >
              {c.kind === "weapon" ? "무기" : "방어구"}
              {slotMark(c.size)}
            </button>
          ))}
        </div>
      </div>
      <div className="quick-line">
        <span className="quick-label" />
        <div className="chips">
          {slots.length === 0 && <span className="muted small">슬롯 없음</span>}
          {slots.map((s, i) => (
            <button key={i} type="button" className={`chip ${s.kind}`} title="눌러서 빼기" onClick={() => setSlots((xs) => xs.filter((_, j) => j !== i))}>
              {s.kind === "weapon" ? "무기" : "방어구"}
              {slotMark(s.size)} ×
            </button>
          ))}
        </div>
      </div>
      {warnings.length > 0 && (
        <ul className="problems">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <button type="button" className="primary" disabled={chosen.length === 0} onClick={add}>
        {submitLabel}
      </button>
    </div>
  );
}

// ---------------- 아티아 무기 ----------------

function ArtianSection({ ix, profile, update }: Props) {
  const weaponItems = useMemo(
    () =>
      ix.data.weapons
        .filter((w) => w.gogmaArtian || w.artianR8)
        .sort((a, b) => a.kind.localeCompare(b.kind) || Number(b.gogmaArtian) - Number(a.gogmaArtian) || a.attack - b.attack)
        .map((w) => ({
          key: w.id,
          label: w.gogmaArtian ? `${w.name.ko} (고마 아티아 ${WEAPON_KIND_KO[w.kind]})` : w.name.ko,
          detail: w.gogmaArtian ? `기본형 공격 ${w.attack}${w.affinity ? ` 회심 ${w.affinity}%` : ""}` : "③③③",
          search: `${WEAPON_KIND_KO[w.kind]} ${w.name.en} ${w.gogmaArtian ? "고마 gogma" : "아티아 artian"}`,
        })),
    [ix],
  );
  const bonusItems = useMemo(() => {
    const of = (k: "set" | "group") =>
      ix.data.skills
        .filter((s) => s.kind === k && ix.bonus.has(s.id))
        .sort((a, b) => a.name.ko.localeCompare(b.name.ko, "ko"))
        .map((s) => ({ key: s.id, label: s.name.ko, search: s.name.en }));
    return { set: of("set"), group: of("group") };
  }, [ix]);
  const [adding, setAdding] = useState(false);

  const edit = (uid: string, patch: Partial<OwnedArtian>) =>
    update((p) => ({ ...p, artian: p.artian.map((a) => (a.uid === uid ? { ...a, ...patch } : a)) }));
  const num = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? null : Math.round(Number(v)));

  return (
    <section className="panel" aria-label="아티아 무기">
      <div className="panel-head">
        <h2>아티아 무기 <span className="muted small">{profile.artian.length}개</span></h2>
      </div>
      <p className="note">
        강화 보너스는 무기마다 달라서 게임 장비 화면의 최종값을 그대로 적어요. 고마 아티아는 붙은 시리즈·그룹 스킬도 골라요. 일반 무기는 전부 가진
        것으로 봐요.
      </p>
      {profile.artian.map((a) => {
        const w = ix.weapon.get(a.weaponId);
        return (
          <div className="artian" key={a.uid}>
            <div className="artian-head">
              <strong>{artianLabel(a, ix)}</strong>
              <button type="button" className="ghost icon" aria-label="이 무기 지우기" onClick={() => {
                if (confirm(`${artianLabel(a, ix)} 를 지울까요?`)) update((p) => ({ ...p, artian: p.artian.filter((x) => x.uid !== a.uid) }));
              }}>
                ×
              </button>
            </div>
            <div className="artian-grid">
              <label>
                기본형
                <Picker items={weaponItems} value={a.weaponId} placeholder="무기" onChange={(id) => id !== null && edit(a.uid, { weaponId: id, ...(ix.weapon.get(id)?.gogmaArtian ? {} : { setSkill: null, groupSkill: null }) })} />
              </label>
              <label>
                메모
                <input value={a.memo} maxLength={30} placeholder="예: 불 회심형" onChange={(e) => edit(a.uid, { memo: e.target.value })} />
              </label>
              <label>
                공격력
                <input inputMode="numeric" value={a.attack ?? ""} placeholder="예: 226" onChange={(e) => edit(a.uid, { attack: num(e.target.value) })} />
              </label>
              <label>
                회심률 %
                <input inputMode="numeric" value={a.affinity ?? ""} placeholder="예: 15" onChange={(e) => edit(a.uid, { affinity: num(e.target.value) })} />
              </label>
              <label>
                속성
                <select
                  value={a.element?.type ?? ""}
                  onChange={(e) => edit(a.uid, { element: e.target.value ? { type: e.target.value as ElementType, value: a.element?.value ?? 0 } : null })}
                >
                  <option value="">없음</option>
                  {ELEMENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {SPECIAL_LABEL[t] ?? t}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                속성값
                <input
                  inputMode="numeric"
                  disabled={!a.element}
                  value={a.element?.value ?? ""}
                  placeholder="예: 450"
                  onChange={(e) => a.element && edit(a.uid, { element: { ...a.element, value: num(e.target.value) ?? 0 } })}
                />
              </label>
              {w?.gogmaArtian && (
                <>
                  <label>
                    <span className="tag set">시리즈</span>
                    <Picker items={bonusItems.set} value={a.setSkill} placeholder="붙은 시리즈 스킬" onChange={(id) => edit(a.uid, { setSkill: id })} />
                  </label>
                  <label>
                    <span className="tag group">그룹</span>
                    <Picker items={bonusItems.group} value={a.groupSkill} placeholder="붙은 그룹 스킬" onChange={(id) => edit(a.uid, { groupSkill: id })} />
                  </label>
                </>
              )}
            </div>
          </div>
        );
      })}
      {adding ? (
        <div className="quick-line">
          <Picker
            items={weaponItems}
            value={null}
            autoFocus
            placeholder="무기종이나 이름 (예: 대검, 고마)"
            onChange={(id) => {
              if (id !== null) update((p) => ({ ...p, artian: [...p.artian, newArtian(id)] }));
              setAdding(false);
            }}
          />
          <button type="button" className="ghost" onClick={() => setAdding(false)}>
            취소
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)}>
          + 아티아 무기 추가
        </button>
      )}
    </section>
  );
}

// ---------------- 한계돌파 ----------------

function TranscendSection({ ix, profile, update }: Props) {
  const [query, setQuery] = useState("");
  const [onlyChecked, setOnlyChecked] = useState(false);
  const checked = useMemo(() => new Set(profile.transcended), [profile.transcended]);

  const sets = useMemo(
    () =>
      ix.data.armorSets
        .map((s) => ({ set: s, pieces: s.pieceIds.map((id) => ix.armor.get(id)!).filter((p) => p?.transcendSlots) }))
        .filter((x) => x.pieces.length > 0)
        .sort((a, b) => b.pieces[0].rarity - a.pieces[0].rarity || a.set.name.ko.localeCompare(b.set.name.ko, "ko")),
    [ix],
  );
  const shown = sets.filter(
    (x) => (!query.trim() || matches(query, x.set.name.ko, ...x.pieces.map((p) => p.name.ko))) && (!onlyChecked || x.pieces.some((p) => checked.has(p.id))),
  );

  const toggle = (ids: number[], on: boolean) =>
    update((p) => {
      const next = new Set(p.transcended);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return { ...p, transcended: [...next].sort((a, b) => a - b) };
    });

  return (
    <section className="panel" aria-label="한계돌파">
      <div className="panel-head">
        <h2>한계돌파 <span className="muted small">{checked.size}부위</span></h2>
        <label className="toggle">
          <input type="checkbox" checked={onlyChecked} onChange={(e) => setOnlyChecked(e.target.checked)} />
          체크한 것만
        </label>
      </div>
      <p className="note">레어도 5·6 방어구만 한계돌파할 수 있어요. 체크한 방어구는 빌더에서 늘어난 슬롯으로 계산해요.</p>
      <input className="search" type="search" placeholder="방어구 검색 (초성 가능)" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="transcend-list">
        {shown.map(({ set, pieces }) => {
          const all = pieces.every((p) => checked.has(p.id));
          return (
            <li key={set.id}>
              <label className="toggle set-name">
                <input type="checkbox" checked={all} onChange={(e) => toggle(pieces.map((p) => p.id), e.target.checked)} />
                <strong>{set.name.ko}</strong> <span className="muted small">R{pieces[0].rarity}</span>
              </label>
              <div className="chips">
                {pieces.map((p) => (
                  <label key={p.id} className={`chip ${checked.has(p.id) ? "on" : ""}`} title={p.name.ko}>
                    <input type="checkbox" checked={checked.has(p.id)} onChange={(e) => toggle([p.id], e.target.checked)} />
                    {PART_LABEL[p.part]} {slotsText(p.slots)}→{slotsText(p.transcendSlots!)}
                  </label>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
