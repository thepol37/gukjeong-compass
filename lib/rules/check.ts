// Design Ref: §2.2 ④ 규칙 검사 / §6.3 단계별 실패 처리 — AI 가 낸 분석 결과가 약속(PRD 5번)을 지켰는지 코드로 확인한다.
// Plan SC: SC-4 요약과 원문 링크 100% / SC-2 연결 정확도 — AI 의 실수를 코드로 걸러 낸다.
//
// 검사 항목
//   1. 링크      : 원문 링크가 없으면 목록에서 제외한다. (PRD: "링크가 없는 기사는 목록에 넣지 않는다")
//   2. 과제 번호 : 1~123 의 정수만 남긴다. 남는 게 없으면 "관련 없음".
//   3. 문장 수   : 요약 3문장, 이유 2문장, 대응 방향 2문장 이내.
//   4. 숫자      : 요약·이유의 숫자가 기사 본문에 있어야 한다. 없으면 그 문장을 뺀다.
//   5. 단어      : 요약의 단어가 기사 본문에 있어야 한다. 기사에 없는 말이 많은 문장은 뺀다.
//   6. 근거 문장 : AI 가 댄 근거 문장이 본문에 글자 그대로 있어야 한다. 하나도 없으면 긍정·부정을 "판단 보류"로 바꾼다.
//   7. 대응 방향 : 부정일 때만, "제안:"으로 시작.
//
// 고치는 방식: 새 글을 지어내지 않는다. 문제가 있는 문장을 "빼기만" 한다. (빼는 일은 기사에 없는 말이 생길 위험이 없다)
// 외부 서비스에 의존하지 않는 순수 코드다. (본문을 입력으로 받을 뿐, 저장하지 않는다)

import type { ArticleAnalysis } from "../types";
import { extractNumbers, numberAppearsIn, quoteAppearsIn, splitSentences, wordSupport } from "./text";

export const MAX_SUMMARY_SENTENCES = 3;
export const MAX_REASON_SENTENCES = 2;
export const MAX_RESPONSE_SENTENCES = 2;
/** 문장 안 단어 중 본문에 없는 단어가 이 비율을 넘으면 그 문장을 뺀다 */
export const MAX_UNSUPPORTED_WORD_RATIO = 0.3;
export const TASK_NO_MIN = 1;
export const TASK_NO_MAX = 123;

export type RuleName = "링크" | "과제 번호" | "문장 수" | "숫자" | "단어" | "근거 문장" | "대응 방향" | "요약";

/** 검사에서 걸린 내용 한 건 */
export interface RuleViolation {
  rule: RuleName;
  message: string;
  /** 제외: 기사를 목록에서 뺌 / 고침: 문장·값을 빼거나 바꿈 / 경고: 그대로 두고 알리기만 함 */
  action: "제외" | "고침" | "경고";
}

export interface RuleInput {
  /** 기사 링크 */
  url: string;
  /** AI 분석 결과 */
  analysis: ArticleAnalysis;
  /** 원문에서 읽은 기사 본문 (검사에만 쓰고 저장하지 않는다) */
  body: string;
}

export type RuleOutcome =
  | { drop: true; reason: string }
  | { drop: false; analysis: ArticleAnalysis; violations: RuleViolation[] };

/** 쓸 수 있는 기사 링크(http/https)인지 */
export function isUsableLink(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const u = new URL(url.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

/** 문장 목록을 원래 글처럼 이어 붙인다. */
const join = (sentences: string[]) => sentences.join(" ").trim();

/**
 * 분석 결과를 규칙에 맞게 검사하고 고친다.
 * 기사를 제외해야 하면 { drop: true }, 아니면 고친 결과와 걸린 내용 목록을 돌려준다.
 */
export function checkAnalysis(input: RuleInput): RuleOutcome {
  const { analysis, body } = input;
  const violations: RuleViolation[] = [];
  const note = (rule: RuleName, message: string, action: RuleViolation["action"]) => violations.push({ rule, message, action });

  // 1) 링크 — 없으면 목록에 넣지 않는다.
  if (!isUsableLink(input.url)) return { drop: true, reason: "원문 링크가 없어 목록에서 제외" };

  // 2) 과제 번호 — 1~123 정수만, 중복 없이 번호 순으로.
  const validNos = Array.from(new Set(analysis.taskNos.filter((n) => Number.isInteger(n) && n >= TASK_NO_MIN && n <= TASK_NO_MAX))).sort((a, b) => a - b);
  if (validNos.length < new Set(analysis.taskNos).size) {
    note("과제 번호", `유효하지 않은 국정과제 번호(${analysis.taskNos.filter((n) => !validNos.includes(n)).join(", ")})를 뺐습니다.`, "고침");
  }
  if (validNos.length === 0 || analysis.stance === "관련 없음") {
    // 연결된 과제가 없으면 나머지 칸도 비우고 "관련 없음"으로 정리한다.
    return {
      drop: false,
      violations,
      analysis: { ...analysis, taskNos: [], stance: "관련 없음", summary: "", reason: "", response: "", quotes: [], warnings: dedupe([...analysis.warnings, ...messages(violations)]) },
    };
  }

  // 3·4·5) 요약 — 숫자·단어를 본문과 맞춰 보고, 문장 수를 3문장 이내로 한다.
  const keptSummary: string[] = [];
  for (const sentence of splitSentences(analysis.summary)) {
    const badNumbers = extractNumbers(sentence).filter((n) => !numberAppearsIn(n, body));
    if (badNumbers.length) {
      note("숫자", `요약의 숫자(${badNumbers.map((n) => n.digits + n.unit).join(", ")})가 본문에 없어 그 문장을 뺐습니다.`, "고침");
      continue;
    }
    const words = wordSupport(sentence, body);
    if (words.total > 0 && words.missing.length / words.total > MAX_UNSUPPORTED_WORD_RATIO) {
      note("단어", `기사에 없는 단어가 많아(${words.missing.slice(0, 4).join(", ")}) 그 문장을 뺐습니다.`, "고침");
      continue;
    }
    if (words.missing.length) note("단어", `요약에 본문에서 못 찾은 단어가 있습니다: ${words.missing.join(", ")}`, "경고");
    keptSummary.push(sentence);
  }
  let summary = keptSummary;
  if (summary.length > MAX_SUMMARY_SENTENCES) {
    note("문장 수", `요약이 ${summary.length}문장이라 앞 ${MAX_SUMMARY_SENTENCES}문장만 남겼습니다.`, "고침");
    summary = summary.slice(0, MAX_SUMMARY_SENTENCES);
  }
  if (summary.length === 0 && analysis.summary.trim()) {
    note("요약", "요약 확인 필요: 기사 본문과 맞지 않아 요약을 비웠습니다.", "고침");
  }

  // 이유 — 숫자는 본문과 맞춰 보고, 2문장 이내로 한다. (이유는 국정과제 내용을 언급할 수 있어 단어는 검사하지 않는다)
  const keptReason: string[] = [];
  for (const sentence of splitSentences(analysis.reason)) {
    const badNumbers = extractNumbers(sentence).filter((n) => !numberAppearsIn(n, body));
    if (badNumbers.length) {
      note("숫자", `이유의 숫자(${badNumbers.map((n) => n.digits + n.unit).join(", ")})가 본문에 없어 그 문장을 뺐습니다.`, "고침");
      continue;
    }
    keptReason.push(sentence);
  }
  let reason = keptReason;
  if (reason.length > MAX_REASON_SENTENCES) {
    note("문장 수", `이유가 ${reason.length}문장이라 앞 ${MAX_REASON_SENTENCES}문장만 남겼습니다.`, "고침");
    reason = reason.slice(0, MAX_REASON_SENTENCES);
  }

  // 6) 근거 문장 — 본문에 글자 그대로 있는 것만 남긴다.
  const quotes = analysis.quotes.filter((q) => quoteAppearsIn(q, body));
  if (quotes.length < analysis.quotes.length) {
    note("근거 문장", `근거 문장 ${analysis.quotes.length - quotes.length}개가 본문에 그대로 없어 뺐습니다.`, "고침");
  }
  let stance = analysis.stance;
  let response = analysis.response;
  if ((stance === "긍정" || stance === "부정") && quotes.length === 0) {
    // 근거를 확인할 수 없으면 확신할 수 없다 → 애매할 때는 "판단 보류"(PRD 5번)
    note("근거 문장", `근거 문장을 본문에서 확인할 수 없어 '${stance}'을 '판단 보류'로 바꿨습니다.`, "고침");
    stance = "판단 보류";
    response = "";
  }

  // 7) 대응 방향 — 부정일 때만, "제안:"으로 시작, 2문장 이내.
  if (stance !== "부정") {
    response = "";
  } else {
    const sentences = splitSentences(response.replace(/제안\s*:\s*/g, ""));
    if (sentences.length > MAX_RESPONSE_SENTENCES) {
      note("문장 수", `대응 방향이 ${sentences.length}문장이라 앞 ${MAX_RESPONSE_SENTENCES}문장만 남겼습니다.`, "고침");
    }
    const kept = sentences.slice(0, MAX_RESPONSE_SENTENCES);
    response = kept.length ? `제안: ${join(kept)}` : "";
    if (!response) note("대응 방향", "부정 보도인데 대응 방향이 비어 있습니다.", "경고");
  }

  return {
    drop: false,
    violations,
    analysis: {
      ...analysis,
      taskNos: validNos,
      stance,
      summary: join(summary),
      reason: join(reason),
      response,
      quotes,
      warnings: dedupe([...analysis.warnings, ...messages(violations)]),
    },
  };
}

const messages = (v: RuleViolation[]) => v.map((x) => `[${x.rule}] ${x.message}`);
const dedupe = (list: string[]) => Array.from(new Set(list));
