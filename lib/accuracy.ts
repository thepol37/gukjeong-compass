// Design Ref: §8 Test Plan "정확도" / Plan SC: SC-2 — 연결 정확도 95% 이상 (담당자가 표본을 검토해 맞은 비율 계산)
// 외부 서비스에 의존하지 않는 순수 코드다.
//
// 흐름
//   1) 저장된 보고서에서 기사 표본을 고른다. (본문을 읽고 AI 가 판정한 기사만 — PLAN 위험 대응 "정확도는 본문을 읽은 기사만 따로 잰다")
//   2) 담당자가 엑셀에서 열 수 있는 검토표(CSV)로 내보낸다.
//   3) 담당자가 검토 칸에 O/X 를 적는다.
//   4) 검토표를 읽어 정확도와 신뢰 구간을 계산한다.

import { taskByNo } from "./tasks";
import type { Article, DailyReport, Stance } from "./types";

// ===================================================================
// 1) 표본 고르기
// ===================================================================

/** 표본 한 줄: 어느 날짜의 어느 기사인지 */
export interface SampleItem {
  date: string;
  article: Article;
}

/** 글자로 고정된 난수 씨앗을 만든다. (같은 날짜·같은 크기면 언제나 같은 표본 — 다시 뽑아도 결과가 같다) */
function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 씨앗으로 0~1 난수를 차례로 만드는 함수 (mulberry32) */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], rand: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const STANCES: readonly Stance[] = ["긍정", "부정", "중립", "관련 없음"];

/**
 * 보고서들에서 표본을 고른다.
 *   - 본문을 읽고 AI 가 판정한 기사(basis "본문")만 고른다. 본문 확인 안 됨·분석 실패는 AI 판정이 없으니 뺀다.
 *   - 판정별로 나눠 비율대로 뽑되, 판정마다 최소 몇 건은 들어가게 한다. (부정·관련 없음이 적어도 검토되도록)
 *     "관련 없음"도 넣는 이유: AI 가 관련 있는 기사를 "관련 없음"으로 놓친 경우도 연결 오류이기 때문이다.
 *   - 같은 보고서·같은 크기면 언제나 같은 표본이 나온다.
 */
export function pickSample(reports: DailyReport[], size: number, minPerStance = 5): SampleItem[] {
  const pool: SampleItem[] = reports.flatMap((r) => r.articles.filter((a) => a.basis === "본문").map((article) => ({ date: r.date, article })));
  if (pool.length <= size) return sortSample(pool);

  const rand = rng(seedOf(reports.map((r) => r.date).sort().join(",") + `#${size}`));
  const byStance = new Map(STANCES.map((s) => [s, shuffle(pool.filter((p) => p.article.stance === s), rand)]));

  // 판정별 몫: 비율대로 나누되 최소 minPerStance 건 (그 판정의 기사가 그보다 적으면 있는 만큼)
  const quota = new Map<Stance, number>();
  for (const s of STANCES) {
    const n = byStance.get(s)!.length;
    quota.set(s, Math.min(n, Math.max(minPerStance, Math.round((n / pool.length) * size))));
  }
  // 몫의 합을 size 에 맞춘다. 넘치면 가장 큰 몫부터 줄이고, 모자라면 남은 기사가 많은 판정부터 늘린다.
  let total = Array.from(quota.values()).reduce((a, b) => a + b, 0);
  while (total > size) {
    const s = STANCES.reduce((a, b) => (quota.get(b)! > quota.get(a)! ? b : a));
    quota.set(s, quota.get(s)! - 1);
    total--;
  }
  while (total < size) {
    const s = STANCES.reduce((a, b) => (byStance.get(b)!.length - quota.get(b)! > byStance.get(a)!.length - quota.get(a)! ? b : a));
    if (byStance.get(s)!.length - quota.get(s)! <= 0) break;
    quota.set(s, quota.get(s)! + 1);
    total++;
  }
  return sortSample(STANCES.flatMap((s) => byStance.get(s)!.slice(0, quota.get(s)!)));
}

/** 검토하기 편하게 날짜 → 첫 과제 번호 → 판정 순으로 정렬한다. */
function sortSample(items: SampleItem[]): SampleItem[] {
  const firstNo = (a: Article) => a.taskNos[0] ?? 999;
  return [...items].sort((x, y) => x.date.localeCompare(y.date) || firstNo(x.article) - firstNo(y.article) || x.article.id.localeCompare(y.article.id));
}

// ===================================================================
// 2) 검토표(CSV) 만들기 · 읽기
// ===================================================================

/** 검토표의 칸 이름. 앞쪽은 AI 결과(읽기만), 뒤쪽 REVIEW_COLUMNS 는 담당자가 채우는 칸이다. */
export const COLUMNS = [
  "순번",
  "기사ID",
  "기준일",
  "언론사",
  "기사 제목",
  "원문 링크",
  "AI 연결 과제",
  "AI 판정",
  "AI 요약",
  "AI 판단 이유",
  "AI 대응 방향",
  "자동 검사 메모",
  "연결 맞음(O/X)",
  "올바른 과제 번호",
  "판정 맞음(O/X)",
  "올바른 판정",
  "메모",
] as const;
export const REVIEW_COLUMNS = ["연결 맞음(O/X)", "올바른 과제 번호", "판정 맞음(O/X)", "올바른 판정", "메모"] as const;

/**
 * 엑셀이 칸 내용을 수식으로 실행하지 않도록 막는다. (=, +, -, @ 등으로 시작하면 앞에 ' 를 붙인다)
 * 기사 제목은 인터넷에서 온 글이라 이런 글자로 시작할 수 있다.
 */
function neutralize(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function csvCell(v: string): string {
  const s = neutralize(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function taskLabel(nos: number[]): string {
  if (nos.length === 0) return "(없음)";
  return nos.map((n) => `국정${n} ${taskByNo.get(n)?.title ?? ""}`.trim()).join(" / ");
}

/**
 * 표본을 검토표 CSV 글로 만든다. 엑셀에서 한글이 깨지지 않도록 맨 앞에 BOM 을 붙인다.
 * 기사 본문은 넣지 않는다. (원문 링크로 확인한다)
 */
export function toReviewCsv(items: SampleItem[]): string {
  const rows = items.map((it, i) => {
    const a = it.article;
    return [
      String(i + 1),
      a.id,
      it.date,
      a.source,
      a.title,
      a.url,
      taskLabel(a.taskNos),
      a.stance,
      a.summary,
      a.reason,
      a.response,
      a.warnings.join(" / "),
      "",
      "",
      "",
      "",
      "",
    ];
  });
  return "﻿" + [Array.from(COLUMNS), ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** CSV 글을 줄·칸 목록으로 읽는다. (따옴표 안의 쉼표·줄바꿈·"" 를 처리한다) */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

// ===================================================================
// 3) 정확도 계산
// ===================================================================

/** O/X 칸을 읽는다. 비어 있으면 null(아직 검토 안 함), 알 수 없는 값이면 "invalid" */
export function readMark(v: string | undefined): boolean | null | "invalid" {
  const s = (v ?? "").trim().toUpperCase();
  if (s === "") return null;
  if (["O", "○", "◯", "Y", "YES", "맞음", "1", "TRUE"].includes(s)) return true;
  if (["X", "×", "N", "NO", "틀림", "0", "FALSE"].includes(s)) return false;
  return "invalid";
}

export interface Rate {
  correct: number;
  total: number;
  /** 맞은 비율 (0~1). 검토한 것이 없으면 null */
  rate: number | null;
  /** 95% 신뢰 구간 (Wilson). 표본이 작을수록 넓다 */
  low: number | null;
  high: number | null;
}

/** 맞은 수와 전체 수로 비율과 95% 신뢰 구간(Wilson 방식)을 계산한다. */
export function rateOf(correct: number, total: number): Rate {
  if (total === 0) return { correct, total, rate: null, low: null, high: null };
  const z = 1.96;
  const p = correct / total;
  const denom = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denom;
  return { correct, total, rate: p, low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
}

export interface AccuracyResult {
  /** 검토표의 줄 수 (머리줄 제외) */
  rows: number;
  /** "연결 맞음" 칸을 채운 줄 수 */
  reviewed: number;
  /** SC-2 연결 정확도: AI 가 붙인 과제(또는 "관련 없음")가 맞은 비율 */
  link: Rate;
  /** 그중 AI 가 과제를 붙인 기사만 (잘못 붙인 경우를 본다) */
  linkLinked: Rate;
  /** 그중 AI 가 "관련 없음"으로 둔 기사만 (놓친 경우를 본다) */
  linkUnrelated: Rate;
  /** 판정(긍정·부정·중립) 정확도. 과제를 붙인 기사 중 "판정 맞음" 칸을 채운 것만 */
  stance: Rate;
  /** 판정별 연결 정확도 */
  byStance: Record<Stance, Rate>;
  /** 연결이 틀린 줄 (순번, 기사ID, AI 연결, 올바른 과제 번호, 메모) */
  mistakes: { no: string; id: string; ai: string; correct: string; memo: string }[];
  /** 읽지 못한 칸 (예: O/X 가 아닌 값) */
  problems: string[];
}

/** 검토표 CSV 글을 읽어 정확도를 계산한다. 칸 순서가 바뀌어도 칸 이름으로 찾는다. */
export function scoreReview(csvText: string): AccuracyResult {
  const [head, ...body] = parseCsv(csvText);
  if (!head) throw new Error("검토표가 비어 있습니다.");
  const col = (name: string) => {
    const i = head.findIndex((h) => h.trim() === name);
    if (i < 0) throw new Error(`검토표에 '${name}' 칸이 없습니다. 내보낸 검토표의 칸 이름을 바꾸지 마세요.`);
    return i;
  };
  const iNo = col("순번");
  const iId = col("기사ID");
  const iStance = col("AI 판정");
  const iTasks = col("AI 연결 과제");
  const iLink = col("연결 맞음(O/X)");
  const iFix = col("올바른 과제 번호");
  const iStanceOk = col("판정 맞음(O/X)");
  const iMemo = col("메모");

  const count = { link: [0, 0], linked: [0, 0], unrelated: [0, 0], stance: [0, 0] };
  const per = new Map<Stance, [number, number]>(STANCES.map((s) => [s, [0, 0]]));
  const mistakes: AccuracyResult["mistakes"] = [];
  const problems: string[] = [];
  const add = (c: number[], ok: boolean) => {
    c[1]++;
    if (ok) c[0]++;
  };

  for (const r of body) {
    const no = r[iNo] ?? "?";
    const rawStance = (r[iStance] ?? "").trim();
    // 예전 검토표의 "판단 보류"는 지금의 "중립"이다.
    const aiStance = (rawStance === "판단 보류" ? "중립" : rawStance) as Stance;
    if (!STANCES.includes(aiStance)) {
      problems.push(`순번 ${no}: AI 판정 칸을 알 수 없음 (${aiStance.slice(0, 10)})`);
      continue;
    }
    const link = readMark(r[iLink]);
    if (link === "invalid") problems.push(`순번 ${no}: '연결 맞음' 칸은 O 또는 X 로 적어 주세요 (적힌 값: ${(r[iLink] ?? "").slice(0, 10)})`);
    else if (link !== null) {
      add(count.link, link);
      add(aiStance === "관련 없음" ? count.unrelated : count.linked, link);
      add(per.get(aiStance)!, link);
      if (!link) mistakes.push({ no, id: r[iId] ?? "", ai: r[iTasks] ?? "", correct: (r[iFix] ?? "").trim(), memo: (r[iMemo] ?? "").trim() });
    }
    // 판정 정확도는 과제를 붙였고, 그 연결이 맞은 기사에서만 본다. (연결이 틀리면 판정은 의미가 없다)
    const st = readMark(r[iStanceOk]);
    if (st === "invalid") problems.push(`순번 ${no}: '판정 맞음' 칸은 O 또는 X 로 적어 주세요`);
    else if (st !== null && aiStance !== "관련 없음" && link === true) add(count.stance, st);
  }

  const toRate = (c: number[]) => rateOf(c[0], c[1]);
  return {
    rows: body.length,
    reviewed: count.link[1],
    link: toRate(count.link),
    linkLinked: toRate(count.linked),
    linkUnrelated: toRate(count.unrelated),
    stance: toRate(count.stance),
    byStance: Object.fromEntries(STANCES.map((s) => [s, toRate(per.get(s)!)])) as Record<Stance, Rate>,
    mistakes,
    problems,
  };
}

/** SC-2 목표 */
export const TARGET_LINK_ACCURACY = 0.95;

/**
 * 목표 판정: 비율이 95% 이상인지, 그리고 신뢰 구간의 아래쪽까지 95% 이상인지(표본이 충분히 큰지) 따로 알려 준다.
 * 예: 20건 중 20건이 맞아도 아래쪽은 약 84% 라서 "표본이 더 필요"로 나온다.
 */
export function verdict(r: Rate): "달성" | "달성(표본 더 필요)" | "미달" | "검토 없음" {
  if (r.rate === null || r.low === null) return "검토 없음";
  if (r.rate < TARGET_LINK_ACCURACY) return "미달";
  return r.low >= TARGET_LINK_ACCURACY ? "달성" : "달성(표본 더 필요)";
}
