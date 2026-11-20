// Design Ref: §3.1 Article / §6.3 단계별 실패 처리 — 수집·본문 읽기·AI 분석·규칙 검사의 결과를 모아
// 보고서에 들어갈 기사 한 건(Article)으로 조립한다.
//
// 실패해도 기사를 빠뜨리지 않는다:
//   - 본문을 못 읽은 기사   → AI 판정 없이 "판단 보류" + basis "본문 확인 안 됨"
//   - AI 분석이 실패한 기사 → "판단 보류" + basis "분석 실패" + 경고
//   - 링크가 없는 기사      → 목록에서 제외 (PRD 5번)
// 외부 서비스에 의존하지 않는 순수 코드다. 본문은 검사에만 쓰고 결과에 담지 않는다. (PRD 7번)

import type { Article, ArticleAnalysis, ArticleCandidate } from "../types";
import { checkAnalysis, isUsableLink, type RuleViolation } from "./check";

/** 본문 읽기(작업 4)의 결과 중 여기서 필요한 부분 */
export type BodyLike = { ok: true; text: string } | { ok: false; reason: string };
/** AI 분석(작업 5)의 결과 중 여기서 필요한 부분 */
export type AnalysisLike = { ok: true; result: ArticleAnalysis } | { ok: false; reason: string };

export type BuildOutcome =
  | { drop: true; reason: string }
  | { drop: false; article: Article; violations: RuleViolation[] };

/**
 * 기사 후보 한 건과 그 본문·분석 결과로 Article 을 만든다.
 * analysis 를 생략하면(본문을 못 읽어 AI 를 부르지 않은 경우) "본문 확인 안 됨"으로 만든다.
 */
export function buildArticle(candidate: ArticleCandidate, body: BodyLike, analysis?: AnalysisLike): BuildOutcome {
  if (!isUsableLink(candidate.url)) return { drop: true, reason: "원문 링크가 없어 목록에서 제외" };

  const base = {
    id: candidate.id,
    title: candidate.title,
    url: candidate.url,
    source: candidate.source,
    publishedAt: candidate.publishedAt,
  };

  // 본문을 못 읽은 기사: AI 로 판정하지 않고 "판단 보류"로 둔다. 과제 연결은 확인되지 않은 후보다.
  if (!body.ok) {
    return {
      drop: false,
      violations: [],
      article: {
        ...base,
        taskNos: candidate.taskNos,
        stance: "판단 보류",
        summary: "",
        reason: "",
        response: "",
        basis: "본문 확인 안 됨",
        warnings: [`본문 확인 안 됨: ${body.reason}`, "국정과제 연결은 확인되지 않은 후보입니다."],
      },
    };
  }

  // 본문은 읽었지만 AI 분석이 없거나 실패한 기사
  if (!analysis || !analysis.ok) {
    return {
      drop: false,
      violations: [],
      article: {
        ...base,
        taskNos: candidate.taskNos,
        stance: "판단 보류",
        summary: "",
        reason: "",
        response: "",
        basis: "분석 실패",
        // AI 서비스의 오류 문구는 공개 화면에 싣지 않는다. 자세한 원인은 서버 기록에만 남긴다. (CHECK.md A-6)
        warnings: [analysis ? "AI 분석 실패 (잠시 뒤 다시 실행하면 분석될 수 있습니다)" : "AI 분석 안 함", "국정과제 연결은 확인되지 않은 후보입니다."],
      },
    };
  }

  // 정상: 규칙 검사를 거친 결과로 만든다.
  const checked = checkAnalysis({ url: candidate.url, analysis: analysis.result, body: body.text });
  if (checked.drop) return { drop: true, reason: checked.reason };
  const a = checked.analysis;
  return {
    drop: false,
    violations: checked.violations,
    article: {
      ...base,
      taskNos: a.taskNos,
      stance: a.stance,
      summary: a.summary,
      reason: a.reason,
      response: a.response,
      basis: "본문",
      warnings: a.warnings,
    },
  };
}
