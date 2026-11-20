// Design Ref: §3.1 — 국정과제 123개 데이터를 타입과 함께 읽어 오는 곳.
// 데이터 파일은 data/national-tasks.json (점검: node scripts/check-national-tasks.mjs)

import data from "../data/national-tasks.json";
import type { NationalTask } from "./types";

/** 이재명정부 123대 국정과제 전체 (번호 순서) */
export const tasks: NationalTask[] = data;

/** 번호(1~123)로 국정과제를 찾는 표 */
export const taskByNo: ReadonlyMap<number, NationalTask> = new Map(tasks.map((t) => [t.no, t]));
