// 한글 초성 검색: "ㄱㄱ" 로 "공격" 을 찾는다. 일반 글자는 부분 일치.

const CHOSUNG = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;

export function toChosung(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    out += code >= HANGUL_START && code <= HANGUL_END ? CHOSUNG[Math.floor((code - HANGUL_START) / 588)] : ch;
  }
  return out;
}

const isChosungOnly = (q: string) => [...q].every((ch) => CHOSUNG.includes(ch) || ch === " ");

/** 정렬용 점수: 이름이 검색어로 시작 3, 이름에 포함 2, 보조 정보에만 포함 1, 불일치 0 */
export function score(query: string, label: string, ...rest: string[]): number {
  if (!matches(query, label, ...rest)) return 0;
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const name = label.toLowerCase();
  const target = isChosungOnly(q) ? toChosung(name) : name;
  if (target.startsWith(q)) return 3;
  return matches(query, label) ? 2 : 1;
}

/** 검색어의 모든 단어가 대상 문자열에 들어 있으면 true */
export function matches(query: string, ...targets: string[]): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = targets.join(" ").toLowerCase();
  const hayCho = toChosung(hay);
  return words.every((w) => (isChosungOnly(w) ? hayCho.includes(w) : hay.includes(w)));
}
