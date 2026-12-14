// Design Ref: §4.3 — 새벽 실행(조각 처리·이어서 하기·권한 확인)을 점검한다.
// 인터넷·OpenAI·Vercel 을 쓰지 않는다. 가짜 부품과 임시 폴더로 시험한다. (비용 없음)
//
// 실행: npx tsx scripts/check-run.mts
// 하나라도 틀리면 종료 코드 1로 끝난다.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AnalyzeOutcome } from "../lib/analyze/analyze";
import type { BodyResult } from "../lib/collect/body";
import type { CollectResult } from "../lib/collect/collect";
import { isAuthorized } from "../lib/run/auth";
import { budgetFromEnv, DEFAULT_BUDGET_MS } from "../lib/run/defaults";
import { capCandidates, DEFAULT_MAX_CANDIDATES, runUntilBudget, type RunDeps } from "../lib/run/engine";
import { maxCandidatesFromEnv } from "../lib/run/defaults";
import { decideStart, MAX_CHAIN, parseChain, STALE_MS } from "../lib/run/gate";
import { ReportRepository } from "../lib/storage/reports";
import { FileStore } from "../lib/storage/textStore";
import type { ArticleAnalysis, ArticleCandidate } from "../lib/types";

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✔ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✖ ${name}\n      ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  }
}

// ---------- 시험용 데이터 ----------
const BODY = [
  "정은경 보건복지부 장관은 20일 제주도를 찾아 지역 간담회를 열었다.",
  "복지부는 의료혁신위원회와 함께 제주특별자치도청에서 간담회를 개최했다고 밝혔다.",
  "참석자 30여명은 필수의료 안전망 강화와 도내 의료격차 해소 방안을 논의했다.",
  "제주도는 지난해 10월부터 65세 이상 노인을 대상으로 건강주치의 사업을 시행하고 있다.",
].join(" ");

// 시험 날짜는 오늘(한국 시간)로 한다. 고정 날짜를 쓰면 21일 뒤부터 보관 기간 정리(pruneReports)가 시험 보고서를 지워 버린다.
const DATE = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const candidate = (i: number, over: Partial<ArticleCandidate> = {}): ArticleCandidate => ({
  id: `id${i}`,
  title: `기사 ${i}`,
  url: `https://news${i}.example/a/${i}`,
  urlKind: "original",
  source: `언론사${i}`,
  publishedAt: `2026-11-20T0${i % 10}:00:00+09:00`,
  taskNos: [84],
  description: "",
  ...over,
});
const okAnalysis = (): ArticleAnalysis => ({
  taskNos: [84],
  stance: "중립",
  summary: "정은경 장관이 제주도를 찾아 지역 간담회를 열었다.",
  reason: "복지부가 간담회를 개최해 필수의료 안전망 강화를 논의했다고 보도했다.",
  response: "",
  quotes: ["참석자 30여명은 필수의료 안전망 강화와 도내 의료격차 해소 방안을 논의했다."],
  warnings: [],
  model: "test",
});

interface Calls {
  collect: number;
  analyzed: string[];
}
/** 가짜 부품 묶음. 기사 N건을 수집하고, 모두 본문을 읽을 수 있고 AI 분석도 성공한다 */
function makeDeps(repo: ReportRepository, n: number, over: Partial<RunDeps> = {}, collectOver: Partial<CollectResult> = {}) {
  const calls: Calls = { collect: 0, analyzed: [] };
  let clock = 0;
  const deps: RunDeps = {
    repo,
    batchSize: 2,
    now: () => clock,
    collect: async (date) => {
      calls.collect++;
      return {
        date,
        candidates: Array.from({ length: n }, (_, i) => candidate(i + 1)),
        failures: [],
        stats: { tasksSearched: 123, tasksWithArticles: 1, rawCount: n, sameDayCount: n, keywordMatchCount: n, candidateCount: n, subItemOnlyCount: 0, googleResolved: 0, googleTried: 0, durationMs: 1 },
        ...collectOver,
      };
    },
    readBodies: async (cands) =>
      new Map<string, BodyResult>(cands.map((c) => [c.id, { ok: true, url: c.url, finalUrl: c.url, title: c.title, text: BODY, truncated: false }])),
    analyze: async (input): Promise<AnalyzeOutcome> => {
      calls.analyzed.push(input.articleTitle);
      return { ok: true, result: okAnalysis() };
    },
    ...over,
  };
  return { deps, calls, tick: (ms: number) => (clock += ms) };
}

async function withRepo(fn: (repo: ReportRepository) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "run-check-"));
  try {
    await fn(new ReportRepository(new FileStore(dir)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ===================================================================
console.log("[권한 확인]");
await check("비밀 값이 맞는 'Bearer' 헤더만 통과한다", () => {
  assert.equal(isAuthorized("Bearer abc123", "abc123"), true);
});
await check("틀린 값·헤더 없음·Bearer 아님·길이만 다른 값은 거절한다", () => {
  assert.equal(isAuthorized("Bearer abc124", "abc123"), false);
  assert.equal(isAuthorized(null, "abc123"), false);
  assert.equal(isAuthorized("abc123", "abc123"), false);
  assert.equal(isAuthorized("Bearer abc1234", "abc123"), false);
  assert.equal(isAuthorized("Bearer ", "abc123"), false);
});
await check("비밀 값이 설정되지 않았으면 누구도 통과하지 못한다 (빈 값 포함)", () => {
  assert.equal(isAuthorized("Bearer ", undefined), false);
  assert.equal(isAuthorized("Bearer undefined", undefined), false);
  assert.equal(isAuthorized("Bearer ", ""), false);
  assert.equal(isAuthorized("Bearer ", "  "), false);
});
await check("시간 예산: 기본값이고, 범위를 벗어난 값은 무시한다", () => {
  assert.equal(budgetFromEnv({}), DEFAULT_BUDGET_MS);
  assert.equal(budgetFromEnv({ RUN_BUDGET_MS: "abc" }), DEFAULT_BUDGET_MS);
  assert.equal(budgetFromEnv({ RUN_BUDGET_MS: "999999" }), DEFAULT_BUDGET_MS);
  assert.equal(budgetFromEnv({ RUN_BUDGET_MS: "60000" }), 60000);
});

// ===================================================================
console.log("[한 번에 끝까지]");
await check("수집 → 분석 → 보고서 저장까지 하고 진행 상태를 지운다", () =>
  withRepo(async (repo) => {
    const { deps, calls } = makeDeps(repo, 5);
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    if (out.state !== "done") return;
    assert.equal(out.report.articles.length, 5);
    assert.equal(out.report.status, "완료");
    assert.equal(out.report.counts.related, 5);
    assert.equal(out.report.counts.hold, 5);
    assert.ok(out.report.completedAt);
    assert.equal(calls.collect, 1);
    assert.equal(calls.analyzed.length, 5);
    const saved = await repo.getReport(DATE);
    assert.equal(saved.status, "found");
    assert.equal((await repo.getProgress(DATE)).status, "missing", "끝나면 진행 상태가 지워져야 한다");
  }),
);
await check("후보가 0건이어도 빈 보고서를 저장하고 끝낸다", () =>
  withRepo(async (repo) => {
    const { deps } = makeDeps(repo, 0);
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    if (out.state === "done") assert.equal(out.report.articles.length, 0);
    assert.equal((await repo.getReport(DATE)).status, "found");
  }),
);

// ===================================================================
console.log("[조각으로 나눠 이어서]");
await check("시간 예산이 다 되면 멈추고, 다음 호출이 이어서 해서 같은 결과를 낸다 (기사를 두 번 분석하지 않는다)", () =>
  withRepo(async (repo) => {
    const { deps, calls, tick } = makeDeps(repo, 5, {}, {});
    // 조각 하나(2건)를 처리할 때마다 시계를 100ms 앞으로 보낸다. 예산 150ms → 한 호출에 두 조각까지.
    const base = deps.analyze;
    deps.analyze = async (i) => {
      tick(50);
      return base(i);
    };
    const first = await runUntilBudget(deps, { date: DATE, budgetMs: 150 });
    assert.equal(first.state, "in-progress");
    if (first.state === "in-progress") {
      assert.equal(first.nextIndex, 4);
      assert.equal(first.total, 5);
    }
    assert.equal((await repo.getReport(DATE)).status, "missing", "아직 끝나지 않았으니 보고서는 없다");
    const second = await runUntilBudget(deps, { date: DATE, budgetMs: 150 });
    assert.equal(second.state, "done");
    assert.equal(calls.collect, 1, "이어서 할 때는 다시 수집하지 않는다");
    assert.equal(calls.analyzed.length, 5);
    assert.equal(new Set(calls.analyzed).size, 5, "같은 기사를 두 번 분석하면 안 된다");
    if (second.state === "done") assert.equal(second.report.articles.length, 5);
  }),
);
await check("중간에 오류로 멈춰도 진행 상태가 남아, 다시 하면 끝난 조각은 건너뛴다", () =>
  withRepo(async (repo) => {
    let blow = true;
    const { deps, calls } = makeDeps(repo, 4, {});
    const base = deps.analyze;
    deps.analyze = async (i) => {
      if (blow && i.articleTitle === "기사 3") throw new Error("가짜 장애");
      return base(i);
    };
    await assert.rejects(runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 }), /가짜 장애/);
    const p = await repo.getProgress(DATE);
    assert.equal(p.status, "found");
    if (p.status === "found") {
      assert.equal(p.value.nextIndex, 2, "끝난 첫 조각까지는 저장돼 있어야 한다");
      assert.equal(p.value.articles.length, 2);
    }
    blow = false;
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    assert.equal(calls.collect, 1, "수집은 한 번만");
    assert.equal(calls.analyzed.filter((t) => t === "기사 1").length, 1, "끝난 기사는 다시 분석하지 않는다");
    if (out.state === "done") assert.equal(out.report.articles.length, 4);
  }),
);
await check("수집이 통째로 실패하면 오류를 던지고, 진행 상태는 '수집' 단계로 남아 다음 호출이 수집부터 다시 한다 (처음 시작 시각 유지)", () =>
  withRepo(async (repo) => {
    let broken = true;
    const { deps, calls, tick } = makeDeps(repo, 3);
    const realCollect = deps.collect;
    deps.collect = async (d) => {
      if (broken) throw new Error("검색 서비스 장애");
      return realCollect(d);
    };
    await assert.rejects(runUntilBudget(deps, { date: DATE, budgetMs: 1000 }), /검색 서비스 장애/);
    const p = await repo.getProgress(DATE);
    assert.equal(p.status === "found" ? p.value.stage : "없음", "수집");
    const firstStart = p.status === "found" ? p.value.startedAt : "";
    broken = false;
    tick(60_000);
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    if (out.state === "done") {
      assert.equal(out.report.articles.length, 3);
      assert.equal(out.report.startedAt, firstStart, "다시 수집해도 처음 시작 시각을 유지해야 한다");
    }
    assert.equal(calls.collect, 1, "성공한 수집은 한 번");
  }),
);
await check("진행 상태 파일이 깨져 있으면 처음부터 다시 한다", () =>
  withRepo(async (repo) => {
    const store = new FileStore((repo as unknown as { store: { root: string } }).store.root);
    await store.write(`progress/${DATE}.json`, "{깨진 파일");
    const { deps, calls } = makeDeps(repo, 2);
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    assert.equal(calls.collect, 1);
  }),
);

// ===================================================================
console.log("[이미 끝난 날·다시 실행]");
await check("이미 보고서가 있으면 아무것도 하지 않는다", () =>
  withRepo(async (repo) => {
    const a = makeDeps(repo, 2);
    await runUntilBudget(a.deps, { date: DATE, budgetMs: 1_000_000 });
    const b = makeDeps(repo, 2);
    const out = await runUntilBudget(b.deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "already-done");
    assert.equal(b.calls.collect, 0);
    assert.equal(b.calls.analyzed.length, 0);
  }),
);
await check("force 면 처음부터 다시 하고, 보고서를 새 내용으로 바꾼다", () =>
  withRepo(async (repo) => {
    await runUntilBudget(makeDeps(repo, 2).deps, { date: DATE, budgetMs: 1_000_000 });
    const b = makeDeps(repo, 3);
    const out = await runUntilBudget(b.deps, { date: DATE, force: true, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    assert.equal(b.calls.collect, 1);
    const saved = await repo.getReport(DATE);
    assert.equal(saved.status === "found" ? saved.value.articles.length : -1, 3);
  }),
);
await check("force 로 시작해 중간에 멈춘 뒤, force 없이 이어 부르면 이어서 한다 (이미 있는 옛 보고서에 막히지 않는다)", () =>
  withRepo(async (repo) => {
    await runUntilBudget(makeDeps(repo, 2).deps, { date: DATE, budgetMs: 1_000_000 });
    const b = makeDeps(repo, 5);
    const base = b.deps.analyze;
    b.deps.analyze = async (i) => {
      b.tick(100);
      return base(i);
    };
    const first = await runUntilBudget(b.deps, { date: DATE, force: true, budgetMs: 100 });
    assert.equal(first.state, "in-progress");
    const next = await runUntilBudget(b.deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(next.state, "done");
    if (next.state === "done") assert.equal(next.report.articles.length, 5);
  }),
);

// ===================================================================
console.log("[실패 처리]");
await check("본문을 못 읽은 기사는 AI 를 부르지 않고 '본문 확인 안 됨'으로 남긴다", () =>
  withRepo(async (repo) => {
    const { deps, calls } = makeDeps(repo, 3, {
      readBodies: async (cands) =>
        new Map<string, BodyResult>(
          cands.map((c) => [
            c.id,
            c.id === "id2" ? { ok: false, url: c.url, reason: "유료 기사" } : { ok: true, url: c.url, finalUrl: c.url, title: c.title, text: BODY, truncated: false },
          ]),
        ),
    });
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    if (out.state !== "done") return;
    assert.equal(calls.analyzed.length, 2);
    assert.equal(out.report.counts.unverified, 1);
    assert.equal(out.report.counts.related, 2);
    assert.equal(out.report.articles.find((a) => a.id === "id2")?.basis, "본문 확인 안 됨");
  }),
);
await check("AI 분석이 실패한 기사는 '분석 실패'로 남기고, 보고서 상태를 '일부 실패'로 한다", () =>
  withRepo(async (repo) => {
    const { deps } = makeDeps(repo, 2, {
      analyze: async (): Promise<AnalyzeOutcome> => ({ ok: false, reason: "AI 오류" }),
    });
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    if (out.state !== "done") return;
    assert.equal(out.report.status, "일부 실패");
    assert.equal(out.report.counts.unverified, 2);
    assert.equal(out.report.counts.related, 0);
  }),
);
await check("수집 중 실패한 과제가 있으면 보고서에 기록하고 '일부 실패'로 한다", () =>
  withRepo(async (repo) => {
    const { deps } = makeDeps(repo, 1, {}, { failures: [{ taskNo: 7, reason: "검색 실패" }] });
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    if (out.state !== "done") return;
    assert.equal(out.report.status, "일부 실패");
    assert.deepEqual(out.report.failures, [{ taskNo: 7, reason: "검색 실패" }]);
  }),
);
await check("링크가 쓸 수 없는 기사는 목록에서 빠진다", () =>
  withRepo(async (repo) => {
    const { deps } = makeDeps(repo, 2, {
      collect: async (date) => ({
        date,
        candidates: [candidate(1), candidate(2, { url: "javascript:alert(1)" })],
        failures: [],
        stats: { tasksSearched: 1, tasksWithArticles: 1, rawCount: 2, sameDayCount: 2, keywordMatchCount: 2, candidateCount: 2, subItemOnlyCount: 0, googleResolved: 0, googleTried: 0, durationMs: 1 },
      }),
    });
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state === "done" ? out.report.articles.length : -1, 1);
  }),
);
await check("보고서에 기사 본문이 저장되지 않는다", () =>
  withRepo(async (repo) => {
    const { deps } = makeDeps(repo, 2);
    await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    const saved = await repo.getReport(DATE);
    assert.equal(JSON.stringify(saved).includes("도내 의료격차 해소 방안을 논의했다. 제주도는 지난해"), false, "본문이 통째로 저장됨");
  }),
);


// ===================================================================
console.log("[하루 분석 상한]");
await check("후보가 상한보다 많으면 상한만큼만 분석한다 (원문 링크·최근 기사 먼저)", () =>
  withRepo(async (repo) => {
    const { deps, calls } = makeDeps(repo, 0, { maxCandidates: 3 }, {
      candidates: [candidate(1, { urlKind: "google" }), candidate(2), candidate(3), candidate(4), candidate(5)],
    });
    const out = await runUntilBudget(deps, { date: DATE, budgetMs: 1_000_000 });
    assert.equal(out.state, "done");
    assert.equal(calls.analyzed.length, 3);
    assert.ok(!calls.analyzed.includes("기사 1"), "구글 중간 링크가 원문보다 먼저 남으면 안 된다");
    assert.deepEqual(capCandidates([candidate(1)], 5).dropped, 0);
  }),
);
await check("상한 설정값: 기본값이고, 범위를 벗어나면 무시한다", () => {
  assert.equal(maxCandidatesFromEnv({}), DEFAULT_MAX_CANDIDATES);
  assert.equal(maxCandidatesFromEnv({ MAX_CANDIDATES: "5" }), DEFAULT_MAX_CANDIDATES);
  assert.equal(maxCandidatesFromEnv({ MAX_CANDIDATES: "300" }), 300);
});

console.log("[시작 여부 판단 (동시 실행 막기·멈춘 실행 살리기)]");
{
  const NOW = Date.parse("2026-11-20T20:10:00Z");
  const prog = (minutesAgo: number) => ({
    status: "found" as const,
    value: { date: DATE, stage: "분석" as const, startedAt: "2026-11-20T20:00:00Z", updatedAt: new Date(NOW - minutesAgo * 60_000).toISOString(), candidates: [], nextIndex: 0, articles: [], failures: [] },
  });
  const missing = { status: "missing" as const };
  const report = { status: "found" as const, value: {} as never };
  await check("이어 부르기 횟수: 비면 0, 0 이상 정수만, 음수·글자는 거절", () => {
    assert.equal(parseChain(null), 0);
    assert.equal(parseChain("3"), 3);
    for (const bad of ["-1", "-100", "abc", "1.5", "9999"]) assert.equal(parseChain(bad), null, bad);
    assert.equal(decideStart({ chain: null, force: false, progress: missing, report: missing, now: NOW }).action, "invalid");
    assert.equal(decideStart({ chain: MAX_CHAIN, force: false, progress: missing, report: missing, now: NOW }).action, "invalid");
  });
  await check("다른 실행이 최근에 진행 상태를 갱신했으면 'running' 으로 거절 (force 여도)", () => {
    assert.equal(decideStart({ chain: 0, force: false, progress: prog(1), report: missing, now: NOW }).action, "running");
    assert.equal(decideStart({ chain: 0, force: true, progress: prog(1), report: report, now: NOW }).action, "running");
  });
  await check("진행 상태가 오래 멈춰 있으면 다시 시작해 이어 간다 (예비 정기 실행이 끊긴 날을 살림)", () => {
    assert.equal(decideStart({ chain: 0, force: false, progress: prog(STALE_MS / 60_000 + 1), report: missing, now: NOW }).action, "start");
  });
  await check("스스로 이어 부른 요청(chain>0)은 진행 중이어도 진행한다", () => {
    assert.equal(decideStart({ chain: 2, force: false, progress: prog(0), report: missing, now: NOW }).action, "start");
  });
  await check("보고서가 있고 진행 상태가 없으면 'already-done', force 면 다시 시작", () => {
    assert.equal(decideStart({ chain: 0, force: false, progress: missing, report, now: NOW }).action, "already-done");
    assert.equal(decideStart({ chain: 0, force: true, progress: missing, report, now: NOW }).action, "start");
  });
}

console.log(`\n${passed} 통과, ${failed} 실패`);
process.exit(failed ? 1 : 0);
