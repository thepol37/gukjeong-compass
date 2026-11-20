// Design Ref: §3.1 DailyReport / §5.1 숫자 카드 — 기사 목록으로 하루치 보고서와 숫자(counts)를 만든다.
// 외부 서비스에 의존하지 않는 순수 코드다.
//
// 숫자 세는 규칙 (PRD 3·5번의 "관련 보도 수, 긍정·부정 수")
//   - 관련 보도(related): 국정과제와의 연결이 "확인된" 기사. 판정이 긍정·부정·판단 보류이고 본문을 읽고 분석한 기사.
//   - 긍정·부정·판단 보류: 위 관련 보도 중 판정별 수.
//   - 확인 안 됨(unverified): 본문을 못 읽었거나 AI 분석이 실패해 연결을 확인하지 못한 기사.
//     이 기사들은 "후보"일 뿐이라 관련 보도·판단 보류에 넣지 않고 따로 센다. (숫자가 부풀려지는 것을 막기 위해)
//   - 관련 없음: 센 숫자에 포함하지 않는다. (기사 목록에는 남는다)

import type { Article, DailyReport, ReportStatus } from "./types";

export type ReportCounts = DailyReport["counts"];

/** 기사 목록에서 숫자 카드의 값들을 센다. */
export function computeCounts(articles: Article[]): ReportCounts {
  const counts: ReportCounts = { related: 0, positive: 0, negative: 0, hold: 0, unverified: 0 };
  for (const a of articles) {
    if (a.basis !== "본문") {
      counts.unverified++;
      continue;
    }
    if (a.stance === "관련 없음") continue;
    counts.related++;
    if (a.stance === "긍정") counts.positive++;
    else if (a.stance === "부정") counts.negative++;
    else counts.hold++;
  }
  return counts;
}

export interface BuildReportInput {
  date: string;
  status: ReportStatus;
  startedAt: string;
  completedAt?: string;
  articles: Article[];
  failures: DailyReport["failures"];
}

/**
 * 하루치 보고서를 만든다. 숫자는 기사 목록에서 직접 세므로 기사와 숫자가 어긋나지 않는다.
 * 기사는 게시 시각이 최근인 것부터 정렬한다.
 */
export function buildDailyReport(input: BuildReportInput): DailyReport {
  const articles = [...input.articles].sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt));
  return {
    date: input.date,
    status: input.status,
    startedAt: input.startedAt,
    ...(input.completedAt ? { completedAt: input.completedAt } : {}),
    counts: computeCounts(articles),
    articles,
    failures: input.failures,
  };
}
