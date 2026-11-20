// Design Ref: §2.2 ① 수집, PRD 5번 — "같은 내용의 중복 기사는 1건으로 센다."
//
// 같은 기사가 (1) 여러 검색어에 걸리거나 (2) 구글·네이버에 둘 다 나오거나
// (3) 통신사 기사를 여러 언론사가 제목만 살짝 바꿔 싣는 경우를 한 건으로 묶는다.

/** 제목 비교용으로 다듬는다: [단독]·[속보] 같은 머리표와 기호·공백을 없애고 소문자로 만든다. */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/^\s*(\[[^\]]{1,10}\]|\([^)]{1,10}\))\s*/g, "") // 맨 앞의 [단독], (종합) 같은 머리표
    .replace(/[^0-9a-z가-힣]/g, ""); // 한글·영문·숫자만 남긴다
}

/** 주소 비교용으로 다듬는다: 추적용 꼬리표(utm_*)와 # 뒤를 없앤다. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const key of Array.from(u.searchParams.keys())) {
      if (key.toLowerCase().startsWith("utm_")) u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return url;
  }
}

/** 두 글자씩 끊어 비교하는 유사도(0~1). 1이면 같은 글, 0이면 전혀 다른 글. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = (s: string) => {
    const map = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      map.set(g, (map.get(g) ?? 0) + 1);
    }
    return map;
  };
  const ga = grams(a);
  const gb = grams(b);
  let overlap = 0;
  for (const [g, n] of ga) overlap += Math.min(n, gb.get(g) ?? 0);
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

/** 이 정도 이상 비슷하면 같은 기사로 본다. (제목이 아주 짧으면 완전히 같을 때만) */
export const SAME_ARTICLE_THRESHOLD = 0.85;
const MIN_TITLE_LENGTH_FOR_FUZZY = 8;
/** 포함 관계로 같은 기사를 판단할 때 필요한 최소 제목 길이 (짧은 제목은 우연히 들어 있을 수 있어서) */
const MIN_TITLE_LENGTH_FOR_CONTAINMENT = 12;

/** 두 기사가 같은 내용인지 판단한다. */
export function isSameArticle(
  a: { title: string; url: string },
  b: { title: string; url: string },
): boolean {
  if (normalizeUrl(a.url) === normalizeUrl(b.url)) return true;
  const ta = normalizeTitle(a.title);
  const tb = normalizeTitle(b.title);
  if (ta === tb) return true;
  if (ta.length < MIN_TITLE_LENGTH_FOR_FUZZY || tb.length < MIN_TITLE_LENGTH_FOR_FUZZY) return false;
  // 한쪽 제목이 다른 쪽 제목에 통째로 들어 있으면(뒤에 "[로또]" 같은 꼬리표만 붙은 경우) 같은 기사로 본다.
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.length >= MIN_TITLE_LENGTH_FOR_CONTAINMENT && long.includes(short)) return true;
  return similarity(ta, tb) >= SAME_ARTICLE_THRESHOLD;
}
