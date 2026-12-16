import { useState } from "react";
import type { ChangeEvent } from "react";
import type { GameIndex } from "../core/build.ts";
import type { Profile } from "../core/profile.ts";
import { profileProblems } from "../core/profile.ts";
import { encodeShare, profileFromFile, profileToFile, shareUrl } from "../core/share.ts";
import type { ProfilesApi } from "./useProfiles.ts";

export type Incoming = { profile: Profile; from: "link" | "file" };

const counts = (p: Profile) =>
  [`호석 ${p.talismans.length}개`, p.artian.length ? `아티아 무기 ${p.artian.length}개` : "", p.transcended.length ? `한계돌파 ${p.transcended.length}부위` : ""]
    .filter(Boolean)
    .join(" · ");

/** 맨 위 프로필 줄: 고르기·만들기·이름 바꾸기·삭제·공유 */
export function ProfileBar({ api, onIncoming }: { api: ProfilesApi; onIncoming: (i: Incoming) => void }) {
  const { store, active } = api;
  const [message, setMessage] = useState<string | null>(null);
  const [linkText, setLinkText] = useState<string | null>(null);

  const share = async () => {
    setMessage(null);
    setLinkText(null);
    try {
      const url = shareUrl(location.href, await encodeShare(active));
      const title = `WildsSim · ${active.name}`;
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        // 폰: 카카오톡 등으로 바로 보내기
        await navigator.share({ title, url }).catch(() => undefined);
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        setMessage(`"${active.name}" 링크를 복사했어요 (${url.length.toLocaleString()}자). 친구에게 붙여 넣어 보내 주세요.`);
      } catch {
        setLinkText(url); // 클립보드를 쓸 수 없으면 직접 복사하게 보여준다
      }
    } catch (e) {
      setMessage(`링크를 만들지 못했어요: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const download = () => {
    const blob = new Blob([profileToFile(active)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `wildssim-${active.name}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const openFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      onIncoming({ profile: profileFromFile(await file.text()), from: "file" });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="profile-bar" aria-label="헌터 프로필">
      <label className="profile-select">
        <span className="muted small">헌터</span>
        <select value={store.activeId} onChange={(e) => api.select(e.target.value)} aria-label="헌터 프로필 고르기">
          {store.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.receivedAt ? " (받음)" : ""}
            </option>
          ))}
        </select>
      </label>
      <span className="muted small">{counts(active)}</span>
      <div className="profile-actions">
        <button type="button" className="ghost" onClick={() => {
          const name = prompt("새 헌터 이름 (예: 친구 이름)");
          if (name?.trim()) api.create(name);
        }}>
          + 새 헌터
        </button>
        <button type="button" className="ghost" onClick={() => {
          const name = prompt("헌터 이름 바꾸기", active.name);
          if (name?.trim()) api.rename(active.id, name);
        }}>
          이름 바꾸기
        </button>
        <button
          type="button"
          className="ghost"
          disabled={store.profiles.length < 2}
          title={store.profiles.length < 2 ? "헌터가 하나뿐이면 지울 수 없어요" : undefined}
          onClick={() => {
            if (confirm(`"${active.name}" 헌터를 지울까요? (${counts(active)}) 이 기기에서 되돌릴 수 없어요.`)) api.remove(active.id);
          }}
        >
          지우기
        </button>
        <button type="button" onClick={share}>링크로 공유</button>
        <button type="button" className="ghost" onClick={download}>파일로 저장</button>
        <label className="file-button">
          파일 열기
          <input type="file" accept=".json,application/json" onChange={openFile} hidden />
        </label>
      </div>
      {message && <div className="note">{message}</div>}
      {linkText && (
        <textarea className="link-text" readOnly value={linkText} onFocus={(e) => e.target.select()} aria-label="공유 링크" rows={3} />
      )}
    </section>
  );
}

/** 친구 링크·파일을 열었을 때: 새 헌터로 추가할지, 같은 이름 헌터를 바꿀지 묻는다 */
export function IncomingCard({ incoming, api, ix, onDone }: { incoming: Incoming; api: ProfilesApi; ix: GameIndex; onDone: () => void }) {
  const p = incoming.profile;
  const same = api.store.profiles.find((x) => x.name === p.name);
  const problems = profileProblems(p, ix);
  return (
    <section className="panel incoming" role="dialog" aria-label="받은 헌터 프로필">
      <h2>{incoming.from === "link" ? "친구 링크" : "프로필 파일"}: {p.name}</h2>
      <p>{counts(p)}</p>
      {problems.length > 0 && (
        <ul className="problems">
          {problems.slice(0, 5).map((x, i) => (
            <li key={i}>{x}</li>
          ))}
          {problems.length > 5 && <li>외 {problems.length - 5}건 — 앱이나 데이터 버전이 다를 수 있어요</li>}
        </ul>
      )}
      <div className="profile-actions">
        <button type="button" onClick={() => { api.receive(p, null); onDone(); }}>
          새 헌터로 추가
        </button>
        {same && (
          <button type="button" className="ghost" onClick={() => {
            if (confirm(`이 기기에 있는 "${same.name}" (${counts(same)}) 를 받은 내용으로 바꿀까요?`)) {
              api.receive(p, same.id);
              onDone();
            }
          }}>
            "{same.name}" 바꾸기
          </button>
        )}
        <button type="button" className="ghost" onClick={onDone}>
          받지 않기
        </button>
      </div>
    </section>
  );
}
