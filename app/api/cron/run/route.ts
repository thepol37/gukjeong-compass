// Design Ref: §4.3 GET /api/cron/run — 새벽 일괄 처리의 입구.
// Plan SC: SC-1(오전 8시 전 완료), SC-3(123개 전체)
//
// 동작
//   1. CRON_SECRET 이 맞아야만 통과한다. (아니면 401)
//   2. 바로 "시작했다(202)"고 답한 뒤, 응답이 나간 다음(after) 뒤에서 일을 한다.
//      → Vercel Cron 은 응답을 기다리지 않아도 되고, 처리 시간은 maxDuration 안에서 쓴다.
//   3. 한 번에 다 못 끝내면(시간 예산 초과) 진행 상태를 저장해 두고, 스스로 다시 부른다. 이어서 처리한다.
//   4. 같은 날짜가 처리 중이면 409(running)로 거절하고, 멈춘 실행은 예비 정기 실행이 이어서 살린다.
//
// 주소 사용법
//   GET /api/cron/run                       기준일 = 오늘(한국 시간). 이미 끝났으면 아무것도 하지 않는다.
//   GET /api/cron/run?date=2026-11-20       그 날짜로 실행
//   GET /api/cron/run?date=...&force=1      저장된 결과가 있어도 처음부터 다시
// 모든 요청에 헤더가 필요하다:  Authorization: Bearer <CRON_SECRET>

import { after, type NextRequest } from "next/server";
import { openAiKeyFromEnv } from "@/lib/analyze/analyze";
import { kstDate } from "@/lib/collect/collect";
import { apiError, isValidDate } from "@/lib/errors";
import { isAuthorized } from "@/lib/run/auth";
import { budgetFromEnv, createRunDeps } from "@/lib/run/defaults";
import { runUntilBudget } from "@/lib/run/engine";
import { decideStart, parseChain } from "@/lib/run/gate";

/** 한 번의 서버 실행이 쓸 수 있는 최대 시간(초). 요금제 한도를 넘으면 배포 때 거절될 수 있다. */
export const maxDuration = 300;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function GET(request: NextRequest) {
  if (!isAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return apiError("UNAUTHORIZED");
  }

  const url = request.nextUrl;
  const date = url.searchParams.get("date") ?? kstDate(new Date().toISOString());
  if (!isValidDate(date)) return apiError("INVALID_DATE");
  const force = url.searchParams.get("force") === "1";
  const chainHeader = parseChain(request.headers.get("x-run-chain"));

  // 실행에 꼭 필요한 설정이 빠졌으면, 일을 시작하기 전에 알려 준다. (키 값은 말하지 않는다)
  if (!openAiKeyFromEnv()) return apiError("INTERNAL", "OPENAI_API_KEY 가 설정되지 않았습니다.");
  let deps;
  try {
    deps = createRunDeps();
  } catch (e) {
    return apiError("INTERNAL", e instanceof Error ? e.message : undefined);
  }

  // 시작할지 정한다: 이미 끝났으면 / 다른 실행이 돌고 있으면 시작하지 않는다. (lib/run/gate.ts)
  const [progress, report] = await Promise.all([deps.repo.getProgress(date), deps.repo.getReport(date)]);
  const gate = decideStart({ chain: chainHeader, force, progress, report, now: Date.now() });
  if (gate.action === "invalid") return apiError("INVALID_REQUEST", gate.message);
  if (gate.action === "already-done") return Response.json({ state: "already-done", date });
  if (gate.action === "running") return Response.json({ state: "running", date, updatedAt: gate.updatedAt }, { status: 409 });
  const chain = chainHeader ?? 0;

  const budgetMs = budgetFromEnv();
  const origin = url.origin;
  const secret = process.env.CRON_SECRET!;
  // 배포 보호(로그인 요구)가 켜져 있으면 스스로 부르는 요청이 막힌다. 우회 키가 있으면 같이 보낸다.
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();

  /** 다음 조각을 처리하도록 스스로 다시 부른다. 실패하면 두 번 더 시도한다. (CHECK.md A-2) */
  const callNext = async () => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(`${origin}/api/cron/run?date=${date}`, {
          headers: {
            authorization: `Bearer ${secret}`,
            "x-run-chain": String(chain + 1),
            ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}),
          },
        });
        if (res.ok) return;
        console.error(`[cron/run] 이어서 처리 요청이 거절됨: HTTP ${res.status} (${attempt}번째)`);
      } catch (e) {
        console.error(`[cron/run] 이어서 처리 요청 실패 (${attempt}번째):`, e instanceof Error ? e.message : "알 수 없는 오류");
      }
      await sleep(2000 * attempt);
    }
    // 그래도 안 되면 진행 상태가 남아 있으므로, 다음 예비 정기 실행(vercel.json)이 이어서 처리한다.
  };

  after(async () => {
    try {
      const outcome = await runUntilBudget(deps, { date, force: force && chain === 0, budgetMs });
      console.log(`[cron/run] ${date} ${outcome.state}`, outcome.state === "in-progress" ? `${outcome.nextIndex}/${outcome.total}` : "");
      if (outcome.state === "in-progress") await callNext();
    } catch (e) {
      // 일시적인 오류(저장소·검색 장애 등)일 수 있으니, 진행 상태에서 이어서 다시 시도한다. (횟수 상한 MAX_CHAIN)
      console.error("[cron/run] 실행 중 오류:", e instanceof Error ? e.message : "알 수 없는 오류");
      await callNext();
    }
  });

  return Response.json({ state: "started", date, chain }, { status: 202 });
}
