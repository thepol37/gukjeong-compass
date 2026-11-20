// Design Ref: §4.3 — 새벽 실행 요청을 받았을 때 "시작할지, 거절할지"를 정하는 순수 규칙. (CHECK.md A-2·A-3·A-7)
//   - 같은 날짜가 이미 처리 중이면 새로 시작하지 않는다. (동시 실행 → AI 비용 두 배, 진행 상태 덮어쓰기 방지)
//   - 처리 중이던 실행이 오래 소식이 없으면(멈춤) 다시 시작해서 이어 간다. (끊긴 날을 살리기)
//   - 이어 부르기 횟수(x-run-chain)는 0 이상 정수만 받는다.

import type { ReadResult } from "../storage/reports";
import type { DailyReport, RunProgress } from "../types";

/** 이어 부르기 최대 횟수 (고장 나서 끝없이 도는 것을 막는다) */
export const MAX_CHAIN = 30;

/**
 * 진행 상태가 이 시간(밀리초) 넘게 갱신되지 않으면 "멈춘 실행"으로 본다.
 * 한 번의 서버 실행(최대 300초) 동안은 조각마다 갱신되므로, 그보다 넉넉히 잡는다.
 */
export const STALE_MS = 6 * 60 * 1000;

export type GateDecision =
  | { action: "start" }
  | { action: "already-done" }
  | { action: "running"; updatedAt: string }
  | { action: "invalid"; message: string };

/** x-run-chain 헤더를 읽는다. 없으면 0, 0 이상 정수가 아니면 null */
export function parseChain(header: string | null): number | null {
  if (header === null || header === "") return 0;
  return /^\d{1,3}$/.test(header) ? Number(header) : null;
}

export function decideStart(input: {
  chain: number | null;
  force: boolean;
  progress: ReadResult<RunProgress>;
  report: ReadResult<DailyReport>;
  now: number;
}): GateDecision {
  const { chain, force, progress, report, now } = input;
  if (chain === null) return { action: "invalid", message: "이어 부르기 횟수 형식이 올바르지 않습니다." };
  if (chain >= MAX_CHAIN) return { action: "invalid", message: "이어서 처리하는 횟수가 너무 많아 멈췄습니다." };
  // 스스로 이어 부른 요청은 앞 실행이 넘겨준 것이므로 그대로 진행한다.
  if (chain > 0) return { action: "start" };

  if (progress.status === "found") {
    const updated = Date.parse(progress.value.updatedAt);
    // 최근에 갱신됐으면 다른 실행이 아직 돌고 있다. force 여도 겹쳐 돌리지 않는다.
    if (Number.isFinite(updated) && now - updated < STALE_MS) return { action: "running", updatedAt: progress.value.updatedAt };
    return { action: "start" }; // 멈춘 실행 → 이어서 한다
  }
  if (!force && report.status === "found") return { action: "already-done" };
  return { action: "start" };
}
