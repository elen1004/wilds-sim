// 저장한 세팅 패널 (빌더 오른쪽): 지금 장비 저장, 즐겨찾기, 불러오기·덮어쓰기·이름 바꾸기·지우기

import { useMemo, useState } from "react";
import type { Build, GameIndex } from "../core/build.ts";
import { summarize } from "../core/build.ts";
import { damageOfSummary } from "../core/damage.ts";
import type { Profile } from "../core/profile.ts";
import type { SavedBuild } from "../core/savedBuilds.ts";
import {
  SAVED_NAME_MAX, addSaved, overwriteSaved, removeSaved, renameSaved, repairSaved, sameBuild, savedForProfile, toggleFavorite,
} from "../core/savedBuilds.ts";
import { applyProfile } from "./Builder.tsx";
import { resolveWeapon, useDamageSettings } from "./Damage.tsx";
import { usePersistentState } from "./usePersistentState.ts";

export const SAVED_KEY = "wildssim.savedBuilds.v1";

export function useSavedBuilds(ix: GameIndex) {
  const [raw, setRaw] = usePersistentState<SavedBuild[]>(SAVED_KEY, () => []);
  const list = useMemo(() => repairSaved(raw), [raw]);
  const set = (fn: (l: SavedBuild[]) => SavedBuild[]) => setRaw((l) => fn(repairSaved(l)));
  return {
    list,
    /** 저장하고 붙은 이름을 돌려준다 */
    save: (profileId: string, build: Build, name = "") => {
      const { saved } = addSaved(list, profileId, build, name, ix);
      setRaw((l) => [...repairSaved(l), saved]);
      return saved;
    },
    overwrite: (id: string, build: Build) => set((l) => overwriteSaved(l, id, build)),
    rename: (id: string, name: string) => set((l) => renameSaved(l, id, name)),
    toggleFavorite: (id: string) => set((l) => toggleFavorite(l, id)),
    remove: (id: string) => set((l) => removeSaved(l, id)),
  };
}

const SHOW_FIRST = 4;

function when(iso: string) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function SavedBuildsPanel({
  ix, profile, build, onLoad,
}: { ix: GameIndex; profile: Profile; build: Build; onLoad: (b: Build) => void }) {
  const api = useSavedBuilds(ix);
  const [damageSettings] = useDamageSettings();
  const [name, setName] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [lastLoaded, setLastLoaded] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const mine = useMemo(() => savedForProfile(api.list, profile.id), [api.list, profile.id]);
  const shown = useMemo(() => (favoritesOnly ? mine.filter((s) => s.favorite) : mine), [mine, favoritesOnly]);
  const visible = useMemo(() => (showAll ? shown : shown.slice(0, SHOW_FIRST)), [shown, showAll]);
  const current = mine.find((s) => sameBuild(s.build, build));
  const loaded = lastLoaded ? mine.find((s) => s.id === lastLoaded) : undefined;
  const empty = build.weaponId === null && Object.keys(build.armor).length === 0 && !build.talisman;

  const info = useMemo(() => {
    const out = new Map<string, { weapon: string; skills: string; damage: number | null }>();
    for (const s of visible) {
      const eff = applyProfile(s.build, profile);
      const summary = summarize(eff, ix);
      const weapon = eff.weaponId !== null ? (ix.weapon.get(eff.weaponId)?.name.ko ?? "?") : "무기 없음";
      const skills = [...summary.skills]
        .sort((a, b) => b.level - a.level)
        .slice(0, 4)
        .map((x) => `${ix.skill.get(x.skillId)?.name.ko ?? "?"} ${x.level}`)
        .join(" · ");
      const w = resolveWeapon(ix, eff.weaponId, eff.artianUid, profile);
      const damage = "stats" in w ? damageOfSummary(ix, summary, w.stats, damageSettings).hit : null;
      out.set(s.id, { weapon, skills, damage });
    }
    return out;
  }, [visible, profile, ix, damageSettings]);

  const say = (text: string) => {
    setFlash(text);
    setTimeout(() => setFlash((f) => (f === text ? null : f)), 2500);
  };

  const save = () => {
    const saved = api.save(profile.id, build, name);
    setName("");
    setLastLoaded(saved.id);
    say(`"${saved.name}" 저장했어요`);
  };

  return (
    <section className="panel saved-builds" aria-label="저장한 세팅">
      <div className="panel-head">
        <h2>저장한 세팅 {mine.length > 0 && <span className="muted small">{mine.length}개</span>}</h2>
        {mine.some((s) => s.favorite) && (
          <label className="toggle">
            <input type="checkbox" checked={favoritesOnly} onChange={(e) => setFavoritesOnly(e.target.checked)} />
            즐겨찾기만
          </label>
        )}
      </div>

      <form
        className="saved-save"
        onSubmit={(e) => {
          e.preventDefault();
          if (!empty) save();
        }}
      >
        <input
          value={name}
          maxLength={SAVED_NAME_MAX}
          placeholder="세팅 이름 (비우면 무기 이름)"
          aria-label="세팅 이름"
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="primary" disabled={empty}>
          지금 장비 저장
        </button>
      </form>
      {loaded && !current && !empty && (
        <p className="small">
          불러온 "{loaded.name}"에서 장비를 바꿨어요.{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              api.overwrite(loaded.id, build);
              say(`"${loaded.name}"에 덮어썼어요`);
            }}
          >
            그 세팅에 덮어쓰기
          </button>
        </p>
      )}
      {current && <p className="muted small">지금 장비 = "{current.name}"</p>}
      {flash && <p className="saved-flash small">{flash}</p>}

      {mine.length === 0 ? (
        <p className="note">장비를 맞춘 뒤 "지금 장비 저장"을 누르면 여기에 남아요. ☆을 누르면 즐겨찾기로 맨 위에 고정돼요.</p>
      ) : (
        <ul className="saved-list">
          {visible.map((s) => {
            const i = info.get(s.id);
            return (
              <li key={s.id} className={current?.id === s.id ? "current" : ""}>
                <button
                  type="button"
                  className={`star ${s.favorite ? "on" : ""}`}
                  aria-label={s.favorite ? `${s.name} 즐겨찾기 빼기` : `${s.name} 즐겨찾기`}
                  aria-pressed={s.favorite}
                  onClick={() => api.toggleFavorite(s.id)}
                >
                  {s.favorite ? "★" : "☆"}
                </button>
                <div className="saved-body">
                  {editing?.id === s.id ? (
                    <form
                      className="saved-rename"
                      onSubmit={(e) => {
                        e.preventDefault();
                        api.rename(s.id, editing.name);
                        setEditing(null);
                      }}
                    >
                      <input
                        autoFocus
                        value={editing.name}
                        maxLength={SAVED_NAME_MAX}
                        aria-label="새 이름"
                        onChange={(e) => setEditing({ id: s.id, name: e.target.value })}
                        onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                      />
                      <button type="submit" className="ghost">확인</button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="saved-name"
                      title="빌더로 불러오기"
                      onClick={() => {
                        onLoad(s.build);
                        setLastLoaded(s.id);
                      }}
                    >
                      {s.name}
                    </button>
                  )}
                  <div className="muted small">
                    {i?.weapon}
                    {i?.damage != null && <> · 기대 대미지 <strong className="dmg">{i.damage.toFixed(1)}</strong></>}
                    {" · "}
                    {when(s.updatedAt ?? s.savedAt)}
                  </div>
                  {i?.skills && <div className="muted small saved-skills">{i.skills}</div>}
                </div>
                <div className="saved-actions">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      onLoad(s.build);
                      setLastLoaded(s.id);
                    }}
                  >
                    불러오기
                  </button>
                  <button type="button" className="link small" onClick={() => setEditing({ id: s.id, name: s.name })}>
                    이름
                  </button>
                  <button
                    type="button"
                    className="link small"
                    onClick={() => {
                      if (confirm(`"${s.name}" 세팅을 지울까요?`)) api.remove(s.id);
                    }}
                  >
                    지우기
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > SHOW_FIRST && (
        <button type="button" className="link small" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "접기" : `${shown.length - SHOW_FIRST}개 더 보기`}
        </button>
      )}
    </section>
  );
}
