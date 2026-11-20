// Design Ref: §2.2 ④ 규칙 검사 / §9 — 한국어 글을 다루는 작은 부품들.
// 외부 서비스에 의존하지 않는 순수 코드다. (인터넷·AI 없이 시험할 수 있다)

/** 공백(줄바꿈 포함)을 모두 없앤다. 띄어쓰기가 달라도("의료격차" / "의료 격차") 같은 글로 비교하려고 쓴다. */
export function squash(text: string): string {
  return text.replace(/\s+/g, "");
}

/** 글자 비교용으로 다듬는다: 공백·따옴표·말줄임을 없애고 소문자로 만든다. */
export function normalizeForMatch(text: string): string {
  return squash(text)
    .replace(/[“”‘’"'`『』「」…]/g, "")
    .toLowerCase();
}

/**
 * 글을 문장으로 나눈다.
 * - 마침표(.)·물음표·느낌표·말줄임(…) 뒤에서 나눈다. 닫는 따옴표·괄호는 앞 문장에 붙인다.
 * - 3.5 처럼 숫자 사이의 마침표는 문장 끝이 아니다.
 * - "했다.제주도는" 처럼 마침표 뒤에 띄어쓰기가 없어도 나눈다.
 */
export function splitSentences(text: string): string[] {
  const src = text.replace(/\s+/g, " ").trim();
  if (!src) return [];
  const sentences: string[] = [];
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const isEnd =
      ch === "!" || ch === "?" || ch === "…" || (ch === "." && !(/\d/.test(src[i - 1] ?? "") && /\d/.test(src[i + 1] ?? "")));
    if (!isEnd) continue;
    let end = i + 1;
    while (end < src.length && /[.!?…]/.test(src[end])) end++; // "?!" "..." 처럼 이어진 부호
    while (end < src.length && /["”’』」)\]]/.test(src[end])) end++; // 닫는 따옴표·괄호는 앞 문장에 붙인다
    sentences.push(src.slice(start, end).trim());
    start = end;
    i = end - 1;
  }
  const rest = src.slice(start).trim();
  if (rest) sentences.push(rest);
  return sentences.filter(Boolean);
}

/** 숫자 하나와, 바로 뒤에 붙은 단위(%, 원, 명 등) */
export interface NumberToken {
  /** 쉼표를 뺀 숫자 글자. 예: "1000", "3.5" */
  digits: string;
  /** 뒤따르는 단위. 없으면 "" */
  unit: string;
}

/** 숫자 뒤에 붙으면 "단위"로 보는 말. (조사와 헷갈리는 한 글자 '가' 같은 것은 넣지 않는다) */
const UNITS = ["%", "퍼센트", "달러", "원", "명", "건", "개", "일", "월", "년", "조", "억", "만", "천", "곳", "회", "차", "호", "위", "배", "세", "살", "시", "분", "초", "도", "대", "권", "부", "주"];

/** 글 안의 숫자를 모두 뽑는다. "1,000만원" → { digits: "1000", unit: "만" } */
export function extractNumbers(text: string): NumberToken[] {
  const cleaned = text.replace(/(\d),(?=\d{3}(?!\d))/g, "$1"); // 1,000 → 1000
  const out: NumberToken[] = [];
  for (const m of cleaned.matchAll(/(\d+(?:\.\d+)?)\s*(퍼센트|달러|%|[가-힣])?/g)) {
    const unit = m[2] && UNITS.includes(m[2]) ? m[2] : "";
    out.push({ digits: m[1], unit });
  }
  return out;
}

/**
 * 요약 속 숫자가 기사 본문에 있는지 본다.
 * 숫자가 같고, 단위가 있으면 "숫자+단위"가 본문에 그대로 있어야 한다. (예: 요약의 "17%"는 본문에 "17%"가 있어야 함)
 */
export function numberAppearsIn(token: NumberToken, body: string): boolean {
  const flat = squash(body).replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  if (token.unit) {
    return flat.includes(`${token.digits}${token.unit}`) || flat.includes(`${token.digits} ${token.unit}`);
  }
  // 단위 없는 숫자: 같은 숫자가 다른 숫자의 일부로만 있는 경우(예: 3 vs 13)는 인정하지 않는다.
  return new RegExp(`(?<![\\d.])${token.digits.replace(".", "\\.")}(?![\\d])`).test(flat);
}

/** 단어 끝에 붙는 조사·어미 (긴 것부터 떼야 하므로 길이순으로 둔다) */
const ENDINGS = [
  "입니다", "에서는", "으로는", "이라고", "이라는", "했으며", "했지만", "했다고", "하였다", "했다", "하는", "하고", "하여", "하며",
  "한다", "된다", "됐다", "되는", "으로", "에서", "에게", "에는", "에도", "까지", "부터", "처럼", "보다", "이다", "이며", "이고",
  "였다", "라고", "라는", "했", "한", "할", "함", "된", "됨", "의", "에", "도", "만", "와", "과", "로", "을", "를", "은", "는", "이", "가",
].sort((a, b) => b.length - a.length);

/**
 * 단어의 뿌리(조사·어미를 뗀 부분)를 돌려준다. 예: 복지부는 → 복지부, 논의했다 → 논의
 * 너무 많이 떼도(예: 고속도로 → 고속도) 본문에 "들어 있는지"만 보므로 검사가 느슨해질 뿐 틀리지는 않는다.
 */
export function rootOf(word: string): string {
  let w = word;
  for (let round = 0; round < 2; round++) {
    const hit = ENDINGS.find((e) => w.length - e.length >= 2 && w.endsWith(e));
    if (!hit) break;
    w = w.slice(0, -hit.length);
  }
  return w;
}

/** 요약에서 "기사에 있어야 하는 단어"를 뽑는다. (두 글자 이상의 한글·영문 단어. 숫자는 따로 검사한다) */
export function contentWords(text: string): string[] {
  const words = text.match(/[가-힣]{2,}|[A-Za-z][A-Za-z0-9]{1,}/g) ?? [];
  return words.map((w) => w.toLowerCase());
}

/** 문장 사이에 흔히 쓰이는 연결어·서술어. 기사에 그대로 없어도 요약에 쓸 수 있다. */
const FUNCTION_WORDS = new Set([
  "있다", "없다", "이다", "아니다", "한다", "했다", "된다", "됐다", "하는", "하고", "하여", "위해", "위한", "통해", "대해", "대한",
  "따라", "따르면", "또한", "그리고", "그러나", "하지만", "이에", "이번", "이후", "이전", "지난", "올해", "내년", "현재", "이를", "이는",
  "것으로", "것이", "것을", "수", "등", "및", "각각", "함께", "모두", "다시", "가장", "매우", "관련", "대상", "중심", "계획", "예정",
  "밝혔다", "말했다", "전했다", "설명했다", "강조했다", "나타났다", "것으로", "한편", "다만", "특히", "또", "그",
]);

/** 요약 단어를 본문과 맞춰 본 결과 */
export interface WordSupport {
  /** 검사한 단어 수 (연결어·서술어는 뺀 것, 중복 제외) */
  total: number;
  /** 본문에서 찾을 수 없는 단어 */
  missing: string[];
}

/**
 * 요약의 단어가 기사 본문에 있는지 맞춰 본다.
 * 본문(공백 없이)에 단어의 뿌리가 들어 있으면 "있다"고 본다. 어미가 달라진 말(논의했다/논의했으며)도 뿌리로 비교한다.
 */
export function wordSupport(summary: string, body: string): WordSupport {
  const flatBody = normalizeForMatch(body);
  const missing: string[] = [];
  let total = 0;
  for (const word of new Set(contentWords(summary))) {
    // 조사·어미만 떨어져 나온 글자(예: 인용문 뒤의 "이라고")나 연결어·서술어는 검사하지 않는다.
    if (FUNCTION_WORDS.has(word) || ENDINGS.includes(word)) continue;
    const root = rootOf(word);
    if (root.length < 2) continue;
    total++;
    const found =
      flatBody.includes(root) ||
      // 활용이 바뀐 말(예: "추진했다" → 본문 "추진한다")은 한 글자 줄여서 한 번 더 찾는다.
      (root.length >= 4 && flatBody.includes(root.slice(0, -1)));
    if (!found) missing.push(word);
  }
  return { total, missing };
}

/** 요약의 단어 중 기사 본문에서 찾을 수 없는 것만 돌려준다. */
export function unsupportedWords(summary: string, body: string): string[] {
  return wordSupport(summary, body).missing;
}

/** 근거 문장(quote)이 본문에 글자 그대로(띄어쓰기·따옴표 차이만 무시하고) 들어 있는지 */
export function quoteAppearsIn(quote: string, body: string): boolean {
  const q = normalizeForMatch(quote);
  return q.length >= 6 && normalizeForMatch(body).includes(q);
}
