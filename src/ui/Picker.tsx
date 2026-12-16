import { useId, useMemo, useRef, useState } from "react";
import { score } from "./search.ts";

export type PickerItem<K> = {
  key: K;
  label: string;
  /** 오른쪽에 흐리게 보이는 보조 정보 */
  detail?: string;
  /** 검색에만 쓰는 추가 문자열 (영어 이름, 스킬 이름 등) */
  search?: string;
};

type Props<K> = {
  items: PickerItem<K>[];
  value: K | null;
  onChange: (key: K | null) => void;
  placeholder: string;
  /** 목록에 한 번에 보여줄 최대 개수 */
  limit?: number;
  ariaLabel?: string;
  /** 처음 나타날 때 입력칸에 커서를 둔다 (빠른 입력용) */
  autoFocus?: boolean;
};

/** 검색 가능한 선택 상자 (한글 초성 검색 지원) */
export function Picker<K>({ items, value, onChange, placeholder, limit = 60, ariaLabel, autoFocus }: Props<K>) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(() => items.find((i) => i.key === value) ?? null, [items, value]);
  const filtered = useMemo(() => {
    if (!query.trim()) return items;
    // 이름이 맞는 항목을 앞에, 원래 순서는 유지 (sort 는 안정 정렬)
    return items
      .map((item) => ({ item, s: score(query, item.label, item.detail ?? "", item.search ?? "") }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.item);
  }, [items, query]);
  const shown = filtered.slice(0, limit);

  const choose = (item: PickerItem<K>) => {
    onChange(item.key);
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
  };

  return (
    <div className="picker">
      <input
        ref={inputRef}
        role="combobox"
        aria-label={ariaLabel ?? placeholder}
        aria-expanded={open}
        aria-controls={listId}
        className="picker-input"
        autoFocus={autoFocus}
        placeholder={selected ? selected.label : placeholder}
        value={open ? query : selected?.label ?? ""}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, shown.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter" && shown[active]) choose(shown[active]);
          else if (e.key === "Escape") inputRef.current?.blur();
          else return;
          e.preventDefault();
        }}
      />
      {value !== null && (
        <button type="button" className="picker-clear" aria-label="선택 해제" onClick={() => onChange(null)}>
          ×
        </button>
      )}
      {open && (
        <ul className="picker-list" id={listId} role="listbox">
          {shown.map((item, i) => (
            <li
              key={String(item.key)}
              role="option"
              aria-selected={item.key === value}
              className={i === active ? "active" : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(item);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span>{item.label}</span>
              {item.detail && <span className="detail">{item.detail}</span>}
            </li>
          ))}
          {filtered.length > shown.length && <li className="more">외 {filtered.length - shown.length}개 — 검색어를 더 입력하세요</li>}
          {filtered.length === 0 && <li className="more">결과 없음</li>}
        </ul>
      )}
    </div>
  );
}
