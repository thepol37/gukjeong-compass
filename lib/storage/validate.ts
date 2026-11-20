// Design Ref: §3.1 / §6 — 저장소에서 읽은 글(JSON)이 약속한 모양인지 확인한다.
// 파일이 깨졌거나 다른 프로그램이 만든 파일이어도 화면이 죽지 않고 "손상됨"으로 알 수 있게 한다.
// 외부 도구 없이 직접 확인하는 순수 코드다.

import { isValidDate } from "../errors";
import { isUsableLink } from "../rules/check";
import type { Article, ArticleBasis, ArticleCandidate, DailyReport, ReportStatus, RunProgress, Stance } from "../types";

/** 저장 형식의 버전. 모양이 바뀌면 올리고, 옛 버전 파일을 읽는 방법을 따로 만든다. */
export const SCHEMA_VERSION = 1;

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

const STANCES: readonly Stance[] = ["긍정", "부정", "중립", "관련 없음"];
const BASES: readonly ArticleBasis[] = ["본문", "본문 확인 안 됨", "분석 실패"];
const STATUSES: readonly ReportStatus[] = ["진행 중", "완료", "일부 실패"];
const STAGES: readonly RunProgress["stage"][] = ["수집", "분석", "완료"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isTime = (v: unknown): v is string => isStr(v) && !Number.isNaN(Date.parse(v));
const isTaskNos = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 1 && n <= 123);
const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

/** 기사 한 건이 올바른지 본다. 올바르면 null, 아니면 이유(어디가 틀렸는지) */
function articleProblem(v: unknown, at: string): string | null {
  if (!isObj(v)) return `${at}: 객체가 아님`;
  for (const key of ["id", "title", "url", "source", "summary", "reason", "response"] as const) {
    if (!isStr(v[key])) return `${at}.${key}: 글이 아님`;
  }
  if (!isUsableLink(v.url as string)) return `${at}.url: 쓸 수 없는 링크`;
  if (!isTime(v.publishedAt)) return `${at}.publishedAt: 시각이 아님`;
  if (!isTaskNos(v.taskNos)) return `${at}.taskNos: 1~123 정수 목록이 아님`;
  if (!STANCES.includes(v.stance as Stance)) return `${at}.stance: 알 수 없는 판정`;
  if (!BASES.includes(v.basis as ArticleBasis)) return `${at}.basis: 알 수 없는 근거`;
  if (!isStrArray(v.warnings)) return `${at}.warnings: 글 목록이 아님`;
  return null;
}

function candidateProblem(v: unknown, at: string): string | null {
  if (!isObj(v)) return `${at}: 객체가 아님`;
  for (const key of ["id", "title", "url", "source", "description"] as const) {
    if (!isStr(v[key])) return `${at}.${key}: 글이 아님`;
  }
  if (!isUsableLink(v.url as string)) return `${at}.url: 쓸 수 없는 링크`;
  if (v.urlKind !== "original" && v.urlKind !== "google") return `${at}.urlKind: 알 수 없는 링크 종류`;
  if (!isTime(v.publishedAt)) return `${at}.publishedAt: 시각이 아님`;
  if (!isTaskNos(v.taskNos)) return `${at}.taskNos: 1~123 정수 목록이 아님`;
  return null;
}

function listProblem(list: unknown, name: string, check: (v: unknown, at: string) => string | null): string | null {
  if (!Array.isArray(list)) return `${name}: 목록이 아님`;
  for (let i = 0; i < list.length; i++) {
    const p = check(list[i], `${name}[${i}]`);
    if (p) return p;
  }
  return null;
}

const failureProblem = (v: unknown, at: string): string | null =>
  isObj(v) && Number.isInteger(v.taskNo) && isStr(v.reason) ? null : `${at}: { taskNo, reason } 모양이 아님`;

/**
 * 예전에 저장한 판정 이름을 지금 이름으로 바꾼다. (2026-11-20 "판단 보류" → "중립"으로 이름을 바꿈)
 * 이미 저장된 보고서·진행 상태도 그대로 읽을 수 있게 한다.
 */
const LEGACY_STANCE: Record<string, Stance> = { "판단 보류": "중립" };
const JOSA: Record<string, string> = { 로: "으로", 를: "을", 가: "이", 는: "은", 와: "과" };
/** AI 가 쓴 판단 이유 글 속의 "판단 보류(로/를/…)"도 "중립(으로/을/…)"으로 바꾼다. */
const renameInText = (text: string) =>
  text.replace(/판단 보류(['"’”]?)(로|를|가|는|와)(?![가-힣])/g, (_m, q: string, j: string) => `중립${q}${JOSA[j]}`).replace(/판단 보류/g, "중립");
function upgradeArticles(list: unknown): void {
  if (!Array.isArray(list)) return;
  for (const a of list) {
    if (!isObj(a)) continue;
    if (typeof a.stance === "string" && LEGACY_STANCE[a.stance]) a.stance = LEGACY_STANCE[a.stance];
    for (const key of ["reason", "response"] as const) if (typeof a[key] === "string") a[key] = renameInText(a[key] as string);
    if (Array.isArray(a.warnings)) a.warnings = a.warnings.map((w) => (typeof w === "string" ? renameInText(w) : w));
  }
}

/** 저장된 글에서 버전 칸을 떼어 낸다. 버전이 다르면 이유를 돌려준다. */
function unwrap(raw: unknown): { ok: true; body: Record<string, unknown> } | { ok: false; reason: string } {
  if (!isObj(raw)) return { ok: false, reason: "최상위가 객체가 아님" };
  if (raw.schemaVersion !== SCHEMA_VERSION) return { ok: false, reason: `지원하지 않는 저장 형식 버전: ${String(raw.schemaVersion)}` };
  const { schemaVersion: _version, ...body } = raw;
  void _version;
  return { ok: true, body };
}

/** 하루치 보고서(DailyReport) 검증 */
export function parseReport(raw: unknown): Parsed<DailyReport> {
  const u = unwrap(raw);
  if (!u.ok) return u;
  const r = u.body;
  upgradeArticles(r.articles);
  if (!isStr(r.date) || !isValidDate(r.date)) return { ok: false, reason: "date: YYYY-MM-DD 날짜가 아님" };
  if (!STATUSES.includes(r.status as ReportStatus)) return { ok: false, reason: "status: 알 수 없는 상태" };
  if (!isTime(r.startedAt)) return { ok: false, reason: "startedAt: 시각이 아님" };
  if (r.completedAt !== undefined && !isTime(r.completedAt)) return { ok: false, reason: "completedAt: 시각이 아님" };
  const c = r.counts;
  if (!isObj(c) || !(["related", "positive", "negative", "hold", "unverified"] as const).every((k) => isCount(c[k]))) {
    return { ok: false, reason: "counts: related·positive·negative·hold·unverified 가 0 이상 정수가 아님" };
  }
  const problem =
    listProblem(r.articles, "articles", articleProblem) ?? listProblem(r.failures, "failures", failureProblem);
  if (problem) return { ok: false, reason: problem };
  return { ok: true, value: r as unknown as DailyReport };
}

/** 새벽 실행 진행 상태(RunProgress) 검증 */
export function parseProgress(raw: unknown): Parsed<RunProgress> {
  const u = unwrap(raw);
  if (!u.ok) return u;
  const r = u.body;
  upgradeArticles(r.articles);
  if (!isStr(r.date) || !isValidDate(r.date)) return { ok: false, reason: "date: YYYY-MM-DD 날짜가 아님" };
  if (!STAGES.includes(r.stage as RunProgress["stage"])) return { ok: false, reason: "stage: 알 수 없는 단계" };
  if (!isTime(r.startedAt) || !isTime(r.updatedAt)) return { ok: false, reason: "startedAt/updatedAt: 시각이 아님" };
  if (!isCount(r.nextIndex)) return { ok: false, reason: "nextIndex: 0 이상 정수가 아님" };
  const problem =
    listProblem(r.candidates, "candidates", candidateProblem) ??
    listProblem(r.articles, "articles", articleProblem) ??
    listProblem(r.failures, "failures", failureProblem);
  if (problem) return { ok: false, reason: problem };
  if ((r.nextIndex as number) > (r.candidates as unknown[]).length) return { ok: false, reason: "nextIndex: 후보 수보다 큼" };
  return { ok: true, value: r as unknown as RunProgress };
}

/** 타입만 내보낸다 (다른 파일에서 쓰기 편하게) */
export type { Article, ArticleCandidate };
