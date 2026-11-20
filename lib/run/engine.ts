// Design Ref: §2.2 / §4.3 — 새벽 실행의 알맹이. "수집 → 본문 읽기 → AI 분석 → 규칙 검사 → 보고서 → 저장"을
// 조각(배치) 단위로 처리하고, 조각마다 진행 상태(progress)를 저장해 두어 중간에 끊겨도 이어서 할 수 있게 한다.
// Plan SC: SC-1 — 오전 8시 전에 끝내기 위한 부분. 한 번의 서버 실행 시간 제한을 넘기지 않도록 시간 예산(budgetMs)을 둔다.
//
// 외부 서비스(검색·본문 읽기·AI)는 deps 로 받는다. 그래서 시험에서는 가짜로 바꿔 끼울 수 있다.
// 기사 본문은 이 파일에서도 저장하지 않는다. (분석에만 쓰고 버린다 — PRD 7번)

import type { analyzeArticle, AnalyzeOutcome } from "../analyze/analyze";
import type { BodyResult, readBodies } from "../collect/body";
import type { CollectResult } from "../collect/collect";
import { buildDailyReport } from "../report";
import { buildArticle } from "../rules/article";
import { isUsableLink } from "../rules/check";
import type { ReportRepository } from "../storage/reports";
import type { Article, ArticleCandidate, DailyReport, RunProgress } from "../types";

export interface RunDeps {
  repo: ReportRepository;
  /** 하루치 기사 후보 수집 (실제로는 collectDay) */
  collect: (date: string) => Promise<CollectResult>;
  /** 본문 읽기 (실제로는 readBodies) */
  readBodies: typeof readBodies;
  /** AI 분석 (실제로는 analyzeArticle) */
  analyze: (input: Parameters<typeof analyzeArticle>[0]) => Promise<AnalyzeOutcome>;
  /** 현재 시각(밀리초). 시험에서 시간을 흉내 낼 때 바꾼다 */
  now?: () => number;
  /** 한 조각에 처리할 기사 수 (기본 8) */
  batchSize?: number;
  /** AI 를 동시에 몇 건 부를지 (기본 4) */
  analyzeConcurrency?: number;
}

export interface RunOptions {
  /** 기준일 (YYYY-MM-DD, 한국 시간) */
  date: string;
  /** true 면 저장된 보고서·진행 상태가 있어도 처음부터 다시 한다 */
  force?: boolean;
  /** 이번 호출에서 쓸 수 있는 시간(밀리초). 이 시간이 지나면 다음 조각을 시작하지 않고 멈춘다 */
  budgetMs: number;
}

export type RunOutcome =
  | { state: "already-done"; date: string }
  | { state: "in-progress"; date: string; stage: RunProgress["stage"]; nextIndex: number; total: number }
  | { state: "done"; date: string; report: DailyReport };

/** 목록을 limit 개씩 동시에 처리한다. 결과 순서는 입력 순서와 같다. */
async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** 후보 한 묶음을 본문 읽기 → AI 분석 → 규칙 검사해서 기사 목록으로 만든다. */
async function processBatch(deps: RunDeps, batch: ArticleCandidate[]): Promise<Article[]> {
  const bodies = await deps.readBodies(batch, { concurrency: 4 });
  const built = await mapPool(batch, deps.analyzeConcurrency ?? 4, async (c) => {
    const b: BodyResult | undefined = bodies.get(c.id);
    const body = b?.ok ? { ok: true as const, text: b.text } : { ok: false as const, reason: b && !b.ok ? b.reason : "본문 읽기 결과 없음" };
    // 본문을 읽은 기사만 AI 로 분석한다. (못 읽었으면 AI 를 부르지 않는다)
    const analysis = b?.ok ? await deps.analyze({ articleTitle: b.title, body: b.text, candidateTaskNos: c.taskNos }) : undefined;
    return buildArticle(c, body, analysis);
  });
  return built.flatMap((r) => (r.drop ? [] : [r.article]));
}

/** 모은 기사로 보고서를 만들어 저장하고, 진행 상태를 지운다. 오래된 보고서도 정리한다. */
async function finish(deps: RunDeps, progress: RunProgress): Promise<DailyReport> {
  const now = deps.now ?? Date.now;
  const partial = progress.failures.length > 0 || progress.articles.some((a) => a.basis === "분석 실패");
  const report = buildDailyReport({
    date: progress.date,
    status: partial ? "일부 실패" : "완료",
    startedAt: progress.startedAt,
    completedAt: new Date(now()).toISOString(),
    articles: progress.articles,
    failures: progress.failures,
  });
  await deps.repo.saveReport(report);
  await deps.repo.deleteProgress(progress.date);
  // 보관 기간이 지난 것 정리. 실패해도 오늘 보고서는 이미 저장됐으니 일을 망치지 않는다.
  try {
    await deps.repo.pruneReports();
  } catch (e) {
    console.error("오래된 보고서 정리 실패:", e instanceof Error ? e.message : e);
  }
  return report;
}

/**
 * 시간 예산 안에서 가능한 만큼 처리한다.
 *   - 이미 끝난 날짜면 아무것도 하지 않는다. (force 가 아니면)
 *   - 진행 상태가 있으면 거기서부터 이어 간다. 없으면 처음 수집부터 한다.
 *   - 조각 하나가 끝날 때마다 진행 상태를 저장한다.
 * 수집이 통째로 실패하면 오류를 던진다. (진행 상태는 만들지 않으므로 다음 호출이 처음부터 다시 한다)
 */
export async function runUntilBudget(deps: RunDeps, opt: RunOptions): Promise<RunOutcome> {
  const now = deps.now ?? Date.now;
  const deadline = now() + opt.budgetMs;
  const batchSize = Math.max(1, deps.batchSize ?? 8);
  const { repo } = deps;

  if (opt.force) await repo.deleteProgress(opt.date);

  // 진행 상태가 있으면 이어 하고, 없으면 이미 끝났는지 확인한다.
  // (force 로 시작한 실행의 다음 조각은 force 없이 오는데, 진행 상태가 있으니 이어 갈 수 있다)
  const saved = await repo.getProgress(opt.date);
  let progress: RunProgress | null = saved.status === "found" ? saved.value : null;

  if (!progress) {
    if (!opt.force) {
      const existing = await repo.getReport(opt.date);
      if (existing.status === "found") return { state: "already-done", date: opt.date };
    }
    const startedAt = new Date(now()).toISOString(); // 수집 시작 시각 (완료 시각과 비교해 8시 전 완료를 확인한다)
    const collected = await deps.collect(opt.date);
    progress = {
      date: opt.date,
      stage: "분석",
      startedAt,
      updatedAt: startedAt,
      // 링크를 쓸 수 없는 후보는 목록에 넣지 않는다. (남겨 두면 진행 상태 저장이 거절돼 실행이 영영 멈춘다)
      candidates: collected.candidates.filter((c) => isUsableLink(c.url)),
      nextIndex: 0,
      articles: [],
      failures: collected.failures,
    };
    await repo.saveProgress(progress);
  }

  while (progress.nextIndex < progress.candidates.length && now() < deadline) {
    const batch = progress.candidates.slice(progress.nextIndex, progress.nextIndex + batchSize);
    const articles = await processBatch(deps, batch);
    progress = {
      ...progress,
      articles: [...progress.articles, ...articles],
      nextIndex: progress.nextIndex + batch.length,
      updatedAt: new Date(now()).toISOString(),
    };
    await repo.saveProgress(progress);
  }

  if (progress.nextIndex < progress.candidates.length) {
    return { state: "in-progress", date: opt.date, stage: progress.stage, nextIndex: progress.nextIndex, total: progress.candidates.length };
  }
  return { state: "done", date: opt.date, report: await finish(deps, progress) };
}
