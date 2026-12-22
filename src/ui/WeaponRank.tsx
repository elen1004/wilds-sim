// M4.5 무기별 최대 대미지 순위 결과표. 계산은 core/weaponRank.ts (Worker), 조건 입력은 탐색 화면.

import type { ReactNode } from "react";
import { useState } from "react";
import type { GameIndex } from "../core/build.ts";
import { displayFactor } from "../core/damage.ts";
import type { Profile } from "../core/profile.ts";
import { artianLabel } from "../core/profile.ts";
import { RES_KO } from "../core/resist.ts";
import type { ResKey } from "../core/resist.ts";
import type { Requirement, SearchHit } from "../core/search.ts";
import type { WeaponRankEntry, WeaponRanking } from "../core/weaponRank.ts";

type Props = {
  ix: GameIndex;
  profile: Profile;
  ranking: { done: number; total: number; value: WeaponRanking | null; partial: WeaponRankEntry[] };
  busy: boolean;
  required: Requirement[];
  renderHit: (hit: SearchHit) => ReactNode;
};

const pct = (x: number) => `${x > 0 ? "+" : ""}${x.toFixed(1)}%`;

export function weaponName(ix: GameIndex, profile: Profile, e: Pick<WeaponRankEntry, "weaponId" | "artianUid">): string {
  const artian = e.artianUid ? profile.artian.find((a) => a.uid === e.artianUid) : undefined;
  if (artian) return artianLabel(artian, ix);
  return ix.weapon.get(e.weaponId)?.name.ko ?? `무기 #${e.weaponId}`;
}

export function WeaponRankView({ ix, profile, ranking, busy, required, renderHit }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const v = ranking.value;
  const entries = v?.entries ?? ranking.partial;
  const top = entries.find((e) => e.hit)?.hit?.damage;
  const keyOf = (e: WeaponRankEntry) => e.artianUid ?? String(e.weaponId);

  if (v?.problem) return <p className="note">{v.problem}</p>;
  return (
    <div className="weapon-rank">
      {busy && (
        <>
          <p className="muted small">
            무기마다 계산 중… ({ranking.done}/{ranking.total}) 지금까지의 순위를 먼저 보여줘요.
          </p>
          <progress max={ranking.total || 1} value={ranking.done} />
        </>
      )}
      {v && (
        <p className="muted small">
          후보 {v.candidates}개 중 다른 무기에 완전히 밀리는 {v.dominated}개를 빼고
          {v.pruned > 0 ? `, 최대로 잘 맞춰도 순위에 못 드는 ${v.pruned}개를 건너뛰어` : ""} 계산했어요 · {(v.ms / 1000).toFixed(1)}초
        </p>
      )}
      {v && v.topWithoutRequired !== undefined && top !== undefined && (
        <p className="small">
          원하는 스킬({required.length}개)을 지키느라 1등 무기의 대미지가{" "}
          <strong className={top < v.topWithoutRequired - 1e-6 ? "warn" : ""}>
            {top < v.topWithoutRequired - 1e-6 ? pct(((top - v.topWithoutRequired) / v.topWithoutRequired) * 100) : "줄지 않았어요"}
          </strong>
          {top < v.topWithoutRequired - 1e-6 && (
            <span className="muted"> (원하는 스킬 없이 {v.topWithoutRequired.toFixed(1)})</span>
          )}
        </p>
      )}
      {!busy && v && entries.length === 0 && <p className="note">이 무기종에 계산할 무기가 없어요.</p>}
      {entries.length > 0 && (
        <table className="small">
          <thead>
            <tr>
              <th>#</th>
              <th>무기</th>
              <th>기대 대미지</th>
              <th>1등 대비</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {entries.map((e, i) => {
              const k = keyOf(e);
              const w = ix.weapon.get(e.weaponId);
              const factor = w ? displayFactor(ix, w.kind) : 1;
              const el = e.stats.element;
              return (
                <WeaponRow
                  key={k}
                  rank={i + 1}
                  name={weaponName(ix, profile, e)}
                  artian={!!e.artianUid}
                  stats={`공격 ${Math.round(e.stats.attack * factor)} · 회심 ${e.stats.affinity}%${el ? ` · ${RES_KO[el.type as ResKey] ?? el.type} ${Math.round(el.value * 10)}` : ""} · 슬롯 ${w?.slots.join("-") || "없음"}`}
                  entry={e}
                  top={top}
                  open={open === k}
                  onToggle={() => setOpen((o) => (o === k ? null : k))}
                  detail={open === k && e.hit ? renderHit(e.hit) : null}
                />
              );
            })}
          </tbody>
        </table>
      )}
      {v && entries.some((e) => e.estimated) && (
        <p className="muted small">* 표시는 위쪽 무기들의 최선 세팅에 나온 방어구 안에서만 찾은 값이에요. 실제 최대는 이보다 같거나 조금 클 수 있어요.</p>
      )}
      {v && entries.length > 0 && (
        <p className="muted small">
          대미지 탐색은 근사 계산이라 1~3% 안쪽 차이는 순위가 바뀔 수 있어요. "세팅"을 눌러 장비를 보고 빌더로 보내면 무기까지 함께 바꿔요.
        </p>
      )}
    </div>
  );
}

function WeaponRow({
  rank, name, artian, stats, entry, top, open, onToggle, detail,
}: {
  rank: number;
  name: string;
  artian: boolean;
  stats: string;
  entry: WeaponRankEntry;
  top?: number;
  open: boolean;
  onToggle: () => void;
  detail: ReactNode;
}) {
  const d = entry.hit?.damage;
  return (
    <>
      <tr>
        <td>{rank}</td>
        <td>
          <strong>{name}</strong>
          {artian && <span className="tag transcend">내 아티아</span>}
          <br />
          <span className="muted">{stats}</span>
        </td>
        <td>
          {d !== undefined ? (
            <>
              <strong className="dmg">{d.toFixed(1)}</strong>
              {entry.estimated && <span className="muted">*</span>}
            </>
          ) : (
            <span className="muted">원하는 스킬을 못 맞춤</span>
          )}
        </td>
        <td className={d !== undefined && top !== undefined && d < top - 1e-6 ? "warn" : "muted"}>
          {d !== undefined && top !== undefined ? (Math.abs(d - top) > 1e-6 ? pct(((d - top) / top) * 100) : "1등") : ""}
        </td>
        <td>
          {entry.hit && (
            <button type="button" className="link" aria-expanded={open} onClick={onToggle}>
              {open ? "접기" : "세팅"}
            </button>
          )}
        </td>
      </tr>
      {detail && (
        <tr className="rank-detail">
          <td colSpan={5}>{detail}</td>
        </tr>
      )}
    </>
  );
}
