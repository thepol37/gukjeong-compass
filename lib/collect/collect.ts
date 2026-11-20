// Design Ref: §2.2 ① 수집 — 123개 국정과제를 과제별로 검색해 하루치 "기사 후보" 목록을 만든다.
// Plan SC: SC-3 — 123대 국정과제 전체를 검색 대상에 넣는다. (tasks 에 123개를 넘기면 전부 검색)
//
// 흐름: 과제별 핵심어 검색 → 기준일 기사만 → 제목에 핵심어가 있는 기사만 → 같은 기사 묶기
// 이 단계는 본문을 읽거나 AI로 판정하지 않는다. (작업 4~6에서 이어서 한다)

import { createHash } from "node:crypto";
import { isValidDate } from "../errors";
import type { ArticleCandidate, NationalTask } from "../types";
import { isSameArticle, normalizeUrl } from "./dedupe";
import { buildQuery, keywordsOf, titleHasKeyword } from "./keywords";
import { fetchGoogleNews, fetchNaverNews, type NaverKeys, type RawNews } from "./sources";

export interface CollectOptions {
  /** 기준일 (YYYY-MM-DD, 한국 시간) */
  date: string;
  /** 네이버 키. 없으면 구글 뉴스만 쓴다 */
  naver?: NaverKeys | null;
  /** true(기본)면 제목에 핵심어가 하나도 없는 기사는 뺀다 */
  strict?: boolean;
  /** 한꺼번에 몇 개 과제를 검색할지 (기본 6) */
  concurrency?: number;
  /** 진행 상황을 알려 주는 함수 (처리한 과제 수, 전체 과제 수) */
  onProgress?: (done: number, total: number) => void;
}

export interface CollectFailure {
  taskNo: number;
  reason: string;
}

export interface CollectStats {
  tasksSearched: number;
  tasksWithArticles: number;
  /** 검색 서비스가 준 기사 수 (과제별 합계, 걸러내기 전) */
  rawCount: number;
  /** 기준일에 올라온 기사 수 */
  sameDayCount: number;
  /** 제목에 핵심어가 있는 기사 수 */
  keywordMatchCount: number;
  /** 중복을 묶은 뒤 최종 후보 수 */
  candidateCount: number;
  durationMs: number;
}

export interface CollectResult {
  date: string;
  candidates: ArticleCandidate[];
  failures: CollectFailure[];
  stats: CollectStats;
}

/** 시각(ISO)을 한국 시간 기준 YYYY-MM-DD 로 바꾼다. */
export function kstDate(iso: string): string {
  return new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 링크로 고정 번호를 만든다. (같은 기사는 언제나 같은 번호) */
function makeId(url: string): string {
  return createHash("sha1").update(normalizeUrl(url)).digest("hex").slice(0, 12);
}

interface TaskResult {
  taskNo: number;
  raw: number;
  sameDay: number;
  matched: RawNews[];
  error?: string;
}

/** 국정과제 하나에 대해 검색·날짜 거르기·핵심어 거르기를 한다. */
async function searchOneTask(task: NationalTask, opt: CollectOptions): Promise<TaskResult> {
  const query = buildQuery(task.title);
  const keywords = keywordsOf(task.title);
  const strict = opt.strict ?? true;

  const jobs: Promise<RawNews[]>[] = [fetchGoogleNews(query)];
  if (opt.naver) jobs.push(fetchNaverNews(query, opt.naver));
  const settled = await Promise.allSettled(jobs);

  const errors = settled.flatMap((r) => (r.status === "rejected" ? [errorMessage(r.reason)] : []));
  // 검색 서비스가 전부 실패했을 때만 이 과제를 실패로 본다. (하나라도 되면 그 결과를 쓴다)
  if (errors.length === settled.length) {
    return { taskNo: task.no, raw: 0, sameDay: 0, matched: [], error: errors.join(" / ") };
  }

  const raw = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const sameDay = raw.filter((n) => kstDate(n.publishedAt) === opt.date);
  const matched = strict ? sameDay.filter((n) => titleHasKeyword(n.title, keywords)) : sameDay;
  return { taskNo: task.no, raw: raw.length, sameDay: sameDay.length, matched };
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "알 수 없는 오류";
}

/** 기사 한 건을 후보 목록에 넣는다. 이미 같은 기사가 있으면 과제 번호만 보탠다. */
function addCandidate(list: ArticleCandidate[], news: RawNews, taskNo: number): void {
  const same = list.find((c) => isSameArticle(c, news));
  if (same) {
    if (!same.taskNos.includes(taskNo)) same.taskNos.push(taskNo);
    // 구글 중간 링크보다 언론사 원문 주소가 본문 읽기(작업 4)에 쓸모 있으므로 원문으로 바꾼다.
    if (same.urlKind === "google" && news.urlKind === "original") {
      same.url = news.url;
      same.urlKind = "original";
      same.id = makeId(news.url);
    }
    if (!same.description && news.description) same.description = news.description;
    return;
  }
  list.push({
    id: makeId(news.url),
    title: news.title,
    url: news.url,
    urlKind: news.urlKind,
    source: news.source,
    publishedAt: news.publishedAt,
    taskNos: [taskNo],
    description: news.description,
  });
}

/**
 * 하루치 기사 후보를 모은다.
 * 한 과제가 실패해도 멈추지 않고 나머지를 계속하며, 실패한 과제는 failures 에 기록한다.
 */
export async function collectDay(tasks: NationalTask[], opt: CollectOptions): Promise<CollectResult> {
  if (!isValidDate(opt.date)) throw new Error(`기준일 형식이 올바르지 않습니다: ${opt.date}`);

  const started = Date.now();
  const concurrency = Math.max(1, opt.concurrency ?? 6);
  const results: (TaskResult | undefined)[] = new Array(tasks.length);

  // 일꾼(concurrency 명)이 과제를 하나씩 가져가 검색한다. 결과는 과제 순서 칸에 넣어 순서를 고정한다.
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        try {
          results[i] = await searchOneTask(tasks[i], opt);
        } catch (e) {
          results[i] = { taskNo: tasks[i].no, raw: 0, sameDay: 0, matched: [], error: errorMessage(e) };
        }
        opt.onProgress?.(++done, tasks.length);
      }
    }),
  );

  // 과제 번호 순서대로 합치면 실행할 때마다 결과 순서가 달라지지 않는다.
  const candidates: ArticleCandidate[] = [];
  const failures: CollectFailure[] = [];
  let rawCount = 0;
  let sameDayCount = 0;
  let keywordMatchCount = 0;
  let tasksWithArticles = 0;

  for (const r of results) {
    if (!r) continue;
    if (r.error) {
      failures.push({ taskNo: r.taskNo, reason: r.error });
      continue;
    }
    rawCount += r.raw;
    sameDayCount += r.sameDay;
    keywordMatchCount += r.matched.length;
    if (r.matched.length > 0) tasksWithArticles++;
    for (const news of r.matched) addCandidate(candidates, news, r.taskNo);
  }

  candidates.sort((a, b) => +new Date(b.publishedAt) - +new Date(a.publishedAt));

  return {
    date: opt.date,
    candidates,
    failures,
    stats: {
      tasksSearched: tasks.length,
      tasksWithArticles,
      rawCount,
      sameDayCount,
      keywordMatchCount,
      candidateCount: candidates.length,
      durationMs: Date.now() - started,
    },
  };
}
