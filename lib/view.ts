// Design Ref: §5.1 ① / §5.4 — 보고서의 기사 목록을 화면용 "과제별 묶음"으로 바꾼다. (필터·정렬 포함)
// 외부 서비스에 의존하지 않는 순수 코드다.
//
// 보여 주는 규칙 (숫자 카드와 어긋나지 않게)
//   - 화면에는 긍정·부정·중립 3가지만 보여 준다. (2026-11-20 사용자 결정)
//   - 과제별 묶음에는 "본문을 읽고 국정과제 연결이 확인된" 기사만 넣는다. 한 기사가 여러 과제에 걸리면 각 과제에 모두 나온다.
//   - 본문을 못 읽었거나 AI 분석이 실패한 기사(판정 없음)와 "관련 없음" 기사는 화면에 보이지 않는다. (저장 데이터에는 남는다)

import { taskByNo } from "./tasks";
import type { Article } from "./types";

export const FILTERS = ["전체", "긍정", "부정", "중립"] as const;
export type Filter = (typeof FILTERS)[number];
export const SORTS = ["negative", "count", "no"] as const;
export type Sort = (typeof SORTS)[number];
export const SORT_LABELS: Record<Sort, string> = { negative: "부정 많은 순", count: "기사 많은 순", no: "국정 번호 순" };

export const isFilter = (v: unknown): v is Filter => typeof v === "string" && (FILTERS as readonly string[]).includes(v);
export const isSort = (v: unknown): v is Sort => typeof v === "string" && (SORTS as readonly string[]).includes(v);

export interface TaskGroup {
  taskNo: number;
  title: string;
  articles: Article[];
  negativeCount: number;
}

/** 화면에 보여 줄 기사인지: 본문을 읽고 판정했고, 긍정·부정·중립 중 하나 */
export const isShown = (a: Article) => a.basis === "본문" && a.stance !== "관련 없음";

/** 필터·정렬을 적용해 과제별 묶음을 만든다. 기사는 게시 시각이 최근인 순서를 유지한다. */
export function buildView(articles: Article[], filter: Filter, sort: Sort): TaskGroup[] {
  const shown = [...articles]
    .sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt))
    .filter(isShown)
    .filter((a) => filter === "전체" || a.stance === filter);

  const map = new Map<number, Article[]>();
  for (const a of shown) for (const no of a.taskNos) map.set(no, [...(map.get(no) ?? []), a]);
  const groups: TaskGroup[] = Array.from(map, ([taskNo, list]) => ({
    taskNo,
    title: taskByNo.get(taskNo)?.title ?? "(알 수 없는 국정과제)",
    articles: list,
    negativeCount: list.filter((a) => a.stance === "부정").length,
  }));

  groups.sort((a, b) => {
    if (sort === "negative") return b.negativeCount - a.negativeCount || b.articles.length - a.articles.length || a.taskNo - b.taskNo;
    if (sort === "count") return b.articles.length - a.articles.length || a.taskNo - b.taskNo;
    return a.taskNo - b.taskNo;
  });
  return groups;
}
