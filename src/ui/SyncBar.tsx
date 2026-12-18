// 맨 위 동기화 줄: 다른 컴퓨터와 프로필(호석 등)·저장한 세팅을 자동으로 맞춘다
import { useEffect } from "react";
import { connectSync, disconnectSync, hideSyncHint, reconnectSync, startSync, syncHintHidden, syncNow, useSyncStatus } from "./sync.ts";

const HELP =
  "OneDrive·Google Drive 같은 클라우드 폴더 안의 폴더(예: OneDrive\\WildsSim)를 고르면, 다른 컴퓨터에서도 같은 폴더를 고르는 것만으로 " +
  "헌터 프로필(호석·아티아 무기·한계돌파)과 저장한 세팅이 자동으로 맞춰져요. PC의 Chrome·Edge에서 돼요.";

const time = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "");

export function SyncBar() {
  const st = useSyncStatus();
  useEffect(() => {
    void startSync();
  }, []);

  if (st.state === "unsupported" || st.state === "loading") return null;
  if (st.state === "off") {
    if (syncHintHidden()) return null;
    return (
      <p className="sync-bar muted small" title={HELP}>
        다른 컴퓨터와 세팅·호석 자동 맞추기:{" "}
        <button type="button" className="link small" onClick={() => void connectSync()}>동기화 폴더 고르기</button>{" "}
        <button type="button" className="link small" onClick={hideSyncHint}>숨기기</button>
      </p>
    );
  }
  return (
    <p className="sync-bar muted small" title={HELP}>
      동기화 폴더 <strong>{st.folder}</strong>
      {st.state === "needs-permission" && (
        <>
          {" "}· 브라우저를 다시 켜서 연결이 풀렸어요.{" "}
          <button type="button" onClick={() => void reconnectSync()}>다시 연결</button>
          <span> (묻는 창에서 "방문할 때마다 허용"을 고르면 다음부터 안 물어요)</span>
        </>
      )}
      {st.state === "syncing" && " · 맞추는 중…"}
      {st.state === "ok" && ` · ${time(st.lastSync)}에 맞춤`}
      {st.state === "error" && <span className="bad"> · {st.message}</span>}{" "}
      {(st.state === "ok" || st.state === "error") && (
        <button type="button" className="link small" onClick={() => void syncNow()}>지금 맞추기</button>
      )}{" "}
      <button type="button" className="link small" onClick={() => void connectSync()}>바꾸기</button>{" "}
      <button type="button" className="link small" onClick={() => void disconnectSync()}>끄기</button>
    </p>
  );
}
