import { useEffect, useMemo, useState } from "react";
import type { GameData } from "./data/schema.ts";
import type { GameIndex } from "./core/build.ts";
import { makeIndex } from "./core/build.ts";
import { decodeShare, shareCodeFromHash } from "./core/share.ts";
import { Builder } from "./ui/Builder.tsx";
import { Inventory } from "./ui/Inventory.tsx";
import { Search } from "./ui/Search.tsx";
import { Talismans } from "./ui/Talismans.tsx";
import { IncomingCard, ProfileBar } from "./ui/ProfileBar.tsx";
import type { Incoming } from "./ui/ProfileBar.tsx";
import { useProfiles } from "./ui/useProfiles.ts";
import { SyncBar } from "./ui/SyncBar.tsx";
import { usePersistentState } from "./ui/usePersistentState.ts";

export function App() {
  const [data, setData] = useState<GameData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // 데이터 형식이 코드와 함께 바뀌므로 캐시된 옛 파일을 쓰지 않게 매번 서버에 확인
    fetch(`${import.meta.env.BASE_URL}data/wilds-data.json`, { cache: "no-cache" })
      .then((r) => {
        if (!r.ok) throw new Error(`게임 데이터를 불러오지 못했어요 (HTTP ${r.status}). npm run data:build 를 먼저 실행하세요.`);
        return r.json() as Promise<GameData>;
      })
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const ix = useMemo(() => (data ? makeIndex(data) : null), [data]);

  return (
    <div className="app">
      <header className="top">
        <h1>WildsSim</h1>
        {data && (
          <span className="muted small">
            게임 {data.meta.gameVersion} · 데이터 MHDB {data.meta.sourceVersion.slice(0, 10)}
          </span>
        )}
      </header>
      {error && <p className="problems">{error}</p>}
      {!ix && !error && <p className="note">게임 데이터를 불러오는 중…</p>}
      {ix && <Main ix={ix} />}
      <footer className="muted small">
        비상업 팬 프로젝트 · Capcom과 무관 · 데이터 출처{" "}
        <a href="https://docs.wilds.mhdb.io/" target="_blank" rel="noreferrer">
          MHDB
        </a>
        {" · 감정 호석 생성표 "}
        <a href="https://github.com/dzxrly/MHWS-in-json" target="_blank" rel="noreferrer">
          MHWS-in-json
        </a>
      </footer>
    </div>
  );
}

type View = "builder" | "search" | "talismans" | "inventory";

function Main({ ix }: { ix: GameIndex }) {
  const api = useProfiles();
  const [view, setView] = usePersistentState<View>("wildssim.view.v1", () => "builder");
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  // 친구 링크(#share=...)로 열었으면 프로필을 읽어서 받을지 묻는다
  useEffect(() => {
    const read = () => {
      const code = shareCodeFromHash(location.hash);
      if (!code) return;
      decodeShare(code)
        .then((profile) => setIncoming({ profile, from: "link" }))
        .catch((e: unknown) => setLinkError(e instanceof Error ? e.message : String(e)));
    };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);

  const clearHash = () => {
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  };

  return (
    <>
      <ProfileBar api={api} onIncoming={setIncoming} />
      <SyncBar />
      {linkError && (
        <p className="problems">
          {linkError}{" "}
          <button type="button" className="link" onClick={() => { setLinkError(null); clearHash(); }}>
            닫기
          </button>
        </p>
      )}
      {incoming && (
        <IncomingCard
          incoming={incoming}
          api={api}
          ix={ix}
          onDone={() => {
            setIncoming(null);
            clearHash();
          }}
        />
      )}
      <nav className="tabs view-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={view === "builder"} onClick={() => setView("builder")}>
          빌더
        </button>
        <button type="button" role="tab" aria-selected={view === "search"} onClick={() => setView("search")}>
          탐색
        </button>
        <button type="button" role="tab" aria-selected={view === "talismans"} onClick={() => setView("talismans")}>
          호석
        </button>
        <button type="button" role="tab" aria-selected={view === "inventory"} onClick={() => setView("inventory")}>
          {api.active.name}의 장비
        </button>
      </nav>
      {view === "builder" ? (
        <Builder ix={ix} profile={api.active} updateProfile={api.updateActive} goInventory={() => setView("inventory")} />
      ) : view === "search" ? (
        <Search ix={ix} profile={api.active} goBuilder={() => setView("builder")} />
      ) : view === "talismans" ? (
        <Talismans ix={ix} profile={api.active} update={api.updateActive} goSearch={() => setView("search")} />
      ) : (
        <Inventory ix={ix} profile={api.active} update={api.updateActive} />
      )}
    </>
  );
}
