// Design Ref: §2.2 ① 수집 — 국정과제 제목에서 뉴스 검색에 쓸 핵심어를 뽑는다.
//
// 제목 전체를 검색어로 쓰면 너무 좁아 기사가 거의 안 걸린다.
// 그래서 뜻 없는 말(강화·구축 같은 동작 이름)을 빼고 가장 긴 핵심 단어 3개를 쓴다.

/** 검색어로 쓸모없는 말 (과제 제목에 흔히 들어가는 동작·연결 표현) */
const STOP_WORDS = new Set([
  "위한", "통한", "대한", "기반", "및",
  "강화", "확립", "실현", "구축", "확대", "조성", "구현", "제고", "추진", "완성",
  "도약", "보장", "지원", "육성", "개선", "확보", "확충", "혁신", "증진", "전환", "마련",
  "국민", "정부", "중심",
  "있는", "없는", "하는", "되는", "위해", "함께", "더불어",
]);

/**
 * 단어 끝에 붙은 조사를 떼어 낸다. (세 글자 이상일 때만, 떼고 나서도 두 글자 이상 남을 때만)
 * 예: 수사와 → 수사, 분리를 → 분리, 실용외교로 → 실용외교
 * '로'는 고속도로·에너지고속도로처럼 단어의 일부인 경우가 있어 '도로'로 끝나면 떼지 않는다.
 */
function stripJosa(word: string): string {
  if (word.length < 3) return word;
  const m = word.match(/(으로|에서|을|를|와|과|의|에|로)$/);
  if (!m) return word;
  if (m[1] === "로" && word.endsWith("도로")) return word;
  const stem = word.slice(0, -m[1].length);
  return stem.length >= 2 ? stem : word;
}

/** 검색어로 쓸모없는 모양의 말: 서술어(활력있는·기반한 등)와 '3대'·'4국' 같은 숫자+단위 */
function isNoise(word: string): boolean {
  return /(있는|없는|하는|되는|한)$/.test(word) || /^\d+(대|개|국|년|차)$/.test(word);
}

/** 과제 제목에서 핵심어(최대 3개)를 제목에 나온 순서대로 돌려준다. */
export function keywordsOf(title: string): string[] {
  const tokens = title
    .replace(/\([^)]*\)/g, " ") // 괄호 설명 제거
    .replace(/[‘’“”'"`,.「」『』《》<>]/g, " ") // 따옴표·쉼표·낫표 제거
    .replace(/[·‧ㆍ]/g, " ") // 가운뎃점으로 이어진 말도 따로 센다
    .split(/\s+/)
    .map(stripJosa)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w) && !isNoise(w));

  // 긴 단어일수록 뜻이 구체적이라 우선한다. 길이가 같으면 먼저 나온 단어가 우선이다.
  const picked = new Set(
    tokens
      .map((w, i) => ({ w, i }))
      .sort((a, b) => b.w.length - a.w.length || a.i - b.i)
      .slice(0, 3)
      .map((x) => x.w),
  );
  return Array.from(new Set(tokens.filter((w) => picked.has(w))));
}

/** 뉴스 검색창에 넣을 검색어 (핵심어를 공백으로 이은 것) */
export function buildQuery(title: string): string {
  return keywordsOf(title).join(" ");
}

/** 기사 제목에 핵심어가 하나라도 들어 있는지 (단어만 겹치는 엉뚱한 기사를 줄이는 1차 거름망) */
export function titleHasKeyword(articleTitle: string, keywords: string[]): boolean {
  return keywords.some((k) => articleTitle.includes(k));
}

/**
 * 국정과제 주요내용(contents)에서 세부 항목 이름을 뽑는다. (예: "• 국민투표법 개정\u2003헌법불합치…" → "국민투표법 개정")
 * 공개본의 세부 항목은 과제당 2~7개(전체 약 550개)로, 비공개인 564개 실천과제와 거의 같은 단위다.
 * 과제 제목만으로 검색하면 놓치는 기사를 이 이름들로 한 번 더 찾는다. (검색을 더 충실하게)
 */
export function subItemsOf(contents: string): string[] {
  const items = Array.from(contents.matchAll(/•\s*([^\u2003\n]{2,40}?)\u2003/g), (m) => m[1].replace(/\s+/g, " ").trim());
  return Array.from(new Set(items.filter(Boolean)));
}

/**
 * 세부 항목으로 찾은 기사의 제목 거름망. 세부 항목 핵심어는 짧고 흔한 말("수사", "인력")이 섞여 있어
 * 과제 제목 거름망보다 엄격하게 본다: 세 글자 이상 핵심어가 하나 있거나, 핵심어가 두 개 이상 있어야 통과.
 */
export function titleMatchesSubItem(articleTitle: string, keywords: string[]): boolean {
  const hits = keywords.filter((k) => articleTitle.includes(k));
  return hits.length >= 2 || hits.some((k) => k.length >= 4);
}
