// Design Ref: §5.1 ② — 123대 국정과제 목록의 검색·국정목표 거르기. 외부 서비스에 의존하지 않는 순수 코드다.
// 검색어는 번호(예: 3, 국정3), 제목, 주관부처에서 찾는다. 띄어쓰기·대소문자는 무시한다.

import type { NationalTask } from "./types";

export const GOALS = [
  { no: 1, name: "국민이 하나되는 정치" },
  { no: 2, name: "세계를 이끄는 혁신경제" },
  { no: 3, name: "모두가 잘사는 균형성장" },
  { no: 4, name: "기본이 튼튼한 사회" },
  { no: 5, name: "국익 중심의 외교안보" },
] as const;

const squash = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** 검색어와 국정목표(없으면 전체)로 과제를 거른다. 번호 순서를 유지한다. */
export function filterTasks(tasks: readonly NationalTask[], query: string, goalNo?: number): NationalTask[] {
  const q = squash(query);
  // "3" 이나 "국정3" 처럼 번호만 적으면 그 번호의 과제를 찾는다. (제목에 3이 든 과제까지 섞지 않는다)
  const noMatch = q.match(/^(?:국정)?(\d{1,3})$/);
  return tasks.filter((t) => {
    if (goalNo !== undefined && t.goalNo !== goalNo) return false;
    if (!q) return true;
    if (noMatch) return t.no === Number(noMatch[1]);
    return squash(t.title).includes(q) || squash(t.dept).includes(q);
  });
}

/** 주소의 goal 값을 1~5 정수로 읽는다. 아니면 undefined */
export function parseGoal(v: unknown): number | undefined {
  if (typeof v !== "string" || !/^[1-5]$/.test(v)) return undefined;
  return Number(v);
}
