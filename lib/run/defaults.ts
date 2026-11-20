// Design Ref: §2.1 — 새벽 실행에 진짜 부품(검색·본문 읽기·OpenAI·저장소)을 연결한다.
// 시험에서는 이 파일 대신 가짜 부품으로 engine.ts 를 부른다.

import { analyzeArticle } from "../analyze/analyze";
import { readBodies } from "../collect/body";
import { collectDay } from "../collect/collect";
import { naverKeysFromEnv } from "../collect/sources";
import { ReportRepository } from "../storage/reports";
import { createStore } from "../storage/textStore";
import { tasks } from "../tasks";
import { DEFAULT_MAX_CANDIDATES, type RunDeps } from "./engine";

/** 환경 변수를 보고 진짜 부품을 연결한다. 보관함 설정이 잘못되면 오류를 던진다. */
export function createRunDeps(env: Record<string, string | undefined> = process.env): RunDeps {
  const naver = naverKeysFromEnv(env);
  return {
    repo: new ReportRepository(createStore(env)),
    collect: (date) => collectDay(tasks, { date, naver }),
    readBodies,
    analyze: (input) => analyzeArticle(input),
    maxCandidates: maxCandidatesFromEnv(env),
  };
}

/** 한 번의 서버 실행에서 쓸 시간 예산(밀리초). RUN_BUDGET_MS 로 바꿀 수 있다. (기본 200초) */
export const DEFAULT_BUDGET_MS = 200_000;

export function budgetFromEnv(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.RUN_BUDGET_MS);
  return Number.isFinite(n) && n >= 10_000 && n <= 280_000 ? n : DEFAULT_BUDGET_MS;
}

/** 하루 분석 후보 상한. MAX_CANDIDATES 로 바꿀 수 있다. (10~3000, 아니면 기본값) */
export function maxCandidatesFromEnv(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.MAX_CANDIDATES);
  return Number.isInteger(n) && n >= 10 && n <= 3000 ? n : DEFAULT_MAX_CANDIDATES;
}
