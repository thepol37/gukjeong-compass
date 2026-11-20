// Design Ref: §2.2 ② 본문 읽기 — 기사 원문 페이지를 잠깐 읽어 "본문과 그 페이지의 제목"만 뽑는다.
// Plan SC: PRD 7번 — 기사 본문 전체는 저장·재게시하지 않는다.
//   → 이 파일은 본문을 메모리에서만 다룬다. 파일·저장소에 쓰는 코드는 없다.
//   → 읽은 본문은 AI 분석(작업 5)에 한 번 넘기고 곧바로 버려야 한다.
//
// 지켜야 할 약속:
//   - 로봇임을 밝힌다(User-Agent). 브라우저인 척하지 않는다.
//   - robots.txt 가 금지한 주소, 로그인·유료로 막힌 페이지는 우회하지 않고 "본문 확인 안 됨"으로 둔다.
//   - 내부 주소(사내망·내 컴퓨터)로는 가지 않는다. (netguard.ts)
//   - 같은 사이트에는 천천히 접속한다.

import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import type { ArticleCandidate } from "../types";
import { assertPublicUrl, defaultLookup, SafeFetchError, type LookupFn } from "./netguard";
import { checkRobots, type RobotsCache, type RobotsFetcher } from "./robots";

/** 우리 로봇의 이름 (robots.txt 에서 이 이름으로 규칙을 찾는다) */
export const BOT_NAME = "GukjeongCompassBot";
const USER_AGENT = `${BOT_NAME}/0.1 (government news monitoring; respects robots.txt)`;

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 2_000_000; // 페이지 한 장 최대 2MB
const MAX_ROBOTS_BYTES = 500_000;
const MAX_REDIRECTS = 4;
/** 본문이 이보다 짧으면 "본문을 못 읽은 것"으로 본다 (유료 안내문·자바스크립트로만 보이는 페이지 등) */
export const MIN_BODY_CHARS = 200;
/** AI 에 넘길 본문 최대 길이 (너무 긴 글은 앞부분만) */
export const MAX_BODY_CHARS = 15_000;

/** 본문 읽기 결과 */
export type BodyResult =
  | {
      ok: true;
      /** 읽으려던 주소 */
      url: string;
      /** 리다이렉트를 따라간 뒤의 실제 주소 */
      finalUrl: string;
      /** 원문 페이지가 가진 기사 제목 */
      title: string;
      /** 본문 글 (메모리에서만 쓰고 저장하지 않는다) */
      text: string;
      /** 길이 제한 때문에 뒷부분을 잘랐는지 */
      truncated: boolean;
    }
  | {
      ok: false;
      url: string;
      /** 못 읽은 이유 (화면에 "본문 확인 안 됨" 옆에 보여 줄 수 있다) */
      reason: string;
    };

/** 시험할 때 실제 접속·DNS 를 가짜로 바꿔 끼울 수 있게 한 부품들 */
export interface ReaderDeps {
  fetch?: typeof fetch;
  lookup?: LookupFn;
  robotsCache?: RobotsCache;
}

function failure(url: string, reason: string): BodyResult {
  return { ok: false, url, reason };
}

/** 응답 본문을 최대 maxBytes 까지만 읽는다. 넘으면 SafeFetchError. */
async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > maxBytes) throw new SafeFetchError("용량 초과");
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new SafeFetchError("용량 초과");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** 글자 인코딩 이름을 찾는다. (한국 언론사는 euc-kr 을 쓰는 곳이 아직 있다) */
export function pickCharset(contentType: string | null, head: Uint8Array): string {
  const fromHeader = contentType?.match(/charset=["']?([\w-]+)/i)?.[1];
  if (fromHeader) return fromHeader;
  const sniff = new TextDecoder("latin1").decode(head.subarray(0, 4096));
  return sniff.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
}

/** 바이트를 글자로 바꾼다. 모르는 인코딩이면 utf-8 로 읽는다. */
export function decodeHtml(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/**
 * 언론사 페이지에서 본문 맨 앞이나 뒤에 딸려 오는 화면 부품 글자(글자 크기 버튼, 공유·듣기 버튼 등)를 지운다.
 * 뜻을 바꿀 위험이 있어, 흔하고 분명한 것만 지운다.
 */
const UI_TEXT_PATTERNS: RegExp[] = [
  // 긴 문장 규칙을 먼저 둔다. (짧은 규칙이 먼저 돌면 문장이 반쯤 남는다)
  /기사의 본문 내용은 이 글자\s*크기로 변경됩니다\.?/g,
  /무단\s*전재\s*(및|,)?\s*(재배포|AI\s*학습[^.]*?)\s*금지\.?/g,
  /(뉴스\s*듣기|읽어주는\s*뉴스|기사\s*듣기)/g,
  /글자\s*크기(\s*설정)?(\s*(가|작게|보통|아주\s*크게|매우\s*크게|크게))*/g,
  /(이미지\s*확대보기|확대보기)/g,
  /(기사\s*공유|공유하기|URL\s*복사|스크랩|프린트|인쇄)\b/g,
];

/** 한 줄에서 화면 부품 글자를 지우고, 맨 앞의 글자 크기 버튼('가 가 …')도 지운다. */
export function stripUiText(line: string): string {
  let out = line;
  for (const p of UI_TEXT_PATTERNS) out = out.replace(p, " ");
  out = out.replace(/^(가\s+)+(?=\S)/, ""); // "가 가 가 본문…" 처럼 맨 앞에 글자 크기 버튼만 남은 경우
  return out.replace(/\s+/g, " ").trim();
}

/**
 * HTML 에서 기사 본문과 제목을 뽑는다. 본문을 못 찾으면 null.
 * 광고·메뉴·댓글 같은 부분은 Readability 가 걸러 준다.
 */
export function extractArticle(html: string, pageUrl: string): { title: string; text: string } | null {
  const { document } = parseHTML(html);
  // Readability 가 상대 주소를 풀 때 쓰는 기준 주소를 알려 준다.
  for (const key of ["baseURI", "documentURI"]) {
    try {
      Object.defineProperty(document, key, { value: pageUrl, configurable: true });
    } catch {
      /* 기준 주소를 못 넣어도 본문 추출에는 영향이 없다 */
    }
  }
  const article = new Readability(document as unknown as Document, { charThreshold: 100 }).parse();
  if (!article?.textContent) return null;

  // 줄마다 앞뒤·중복 공백을 정리하고, 빈 줄과 화면 부품 글자(글자 크기 버튼 등)는 없앤다.
  const text = article.textContent
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .map(stripUiText)
    .filter(Boolean)
    .join("\n");
  const title = (article.title || document.title || "").replace(/\s+/g, " ").trim();
  return text ? { title, text } : null;
}

/**
 * 안전 검사(내부 주소 차단)를 거쳐 주소를 가져온다. 리다이렉트는 한 번 갈 때마다 다시 검사한다.
 * checkRobotsRules 가 true 면 갈 때마다 robots.txt 도 확인한다.
 */
async function guardedFetch(
  startUrl: string,
  deps: Required<ReaderDeps>,
  accept: string,
  checkRobotsRules: boolean,
): Promise<{ res: Response; finalUrl: URL }> {
  let current = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicUrl(current, deps.lookup);

    if (checkRobotsRules) {
      const robotsFetcher: RobotsFetcher = async (robotsUrl) => {
        const { res } = await guardedFetch(robotsUrl, deps, "text/plain", false);
        const bytes = await readLimited(res, MAX_ROBOTS_BYTES);
        return { status: res.status, text: new TextDecoder("utf-8").decode(bytes) };
      };
      const verdict = await checkRobots(url, BOT_NAME, robotsFetcher, deps.robotsCache);
      if (!verdict.allowed) throw new SafeFetchError(verdict.reason);
    }

    const res = await deps.fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": USER_AGENT, Accept: accept, "Accept-Language": "ko,en;q=0.5" },
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      current = new URL(location, url).toString();
      continue;
    }
    return { res, finalUrl: url };
  }
  throw new SafeFetchError("접속 실패", "리다이렉트가 너무 많음");
}

/** 네트워크·안전 검사 오류를 사람이 읽을 수 있는 이유로 바꾼다. */
function reasonOf(e: unknown): string {
  if (e instanceof SafeFetchError) return e.message;
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return "시간 초과";
  return "접속 실패";
}

/** 기사 원문 페이지 하나를 읽어 본문을 돌려준다. 실패해도 오류를 던지지 않고 이유를 돌려준다. */
export async function readArticleBody(url: string, deps: ReaderDeps = {}): Promise<BodyResult> {
  const d: Required<ReaderDeps> = {
    fetch: deps.fetch ?? fetch,
    lookup: deps.lookup ?? defaultLookup,
    robotsCache: deps.robotsCache ?? new Map(),
  };
  try {
    const { res, finalUrl } = await guardedFetch(url, d, "text/html,application/xhtml+xml", true);

    if (res.status === 401 || res.status === 402 || res.status === 403) return failure(url, "접근 제한(로그인·유료·차단)");
    if (res.status === 404 || res.status === 410) return failure(url, "페이지 없음");
    if (res.status === 429) return failure(url, "요청 제한(너무 자주 접속)");
    if (res.status >= 400) return failure(url, `서버 오류(${res.status})`);

    const contentType = res.headers.get("content-type");
    if (contentType && !/html|xml/i.test(contentType)) {
      await res.body?.cancel();
      return failure(url, "HTML 페이지가 아님");
    }

    const bytes = await readLimited(res, MAX_BYTES);
    const html = decodeHtml(bytes, pickCharset(contentType, bytes));
    const article = extractArticle(html, finalUrl.toString());
    if (!article) return failure(url, "본문을 찾지 못함");
    if (article.text.length < MIN_BODY_CHARS) return failure(url, "본문이 너무 짧음(유료·로그인 안내 가능)");

    const truncated = article.text.length > MAX_BODY_CHARS;
    return {
      ok: true,
      url,
      finalUrl: finalUrl.toString(),
      title: article.title,
      text: truncated ? article.text.slice(0, MAX_BODY_CHARS) : article.text,
      truncated,
    };
  } catch (e) {
    return failure(url, reasonOf(e));
  }
}

export interface ReadBodiesOptions {
  /** 한꺼번에 읽을 기사 수 (기본 4) */
  concurrency?: number;
  /** 같은 사이트에 연달아 접속할 때 최소 간격(밀리초, 기본 500) */
  perHostDelayMs?: number;
  deps?: ReaderDeps;
  onProgress?: (done: number, total: number) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 기사 후보 여러 건의 본문을 읽는다. 결과는 기사 id → BodyResult 로 돌려준다.
 * 구글 중간 링크는 읽을 수 없으므로 접속하지 않고 이유만 기록한다.
 * 같은 사이트는 한 번에 하나씩, 간격을 두고 읽는다.
 */
export async function readBodies(
  candidates: ArticleCandidate[],
  opt: ReadBodiesOptions = {},
): Promise<Map<string, BodyResult>> {
  const concurrency = Math.max(1, opt.concurrency ?? 4);
  const delay = opt.perHostDelayMs ?? 500;
  const deps: ReaderDeps = { ...opt.deps, robotsCache: opt.deps?.robotsCache ?? new Map() };
  const results = new Map<string, BodyResult>();

  // 사이트(호스트)마다 줄을 세워 한 번에 하나씩, 간격을 두고 접속한다.
  const chains = new Map<string, Promise<unknown>>();
  const lastAt = new Map<string, number>();
  const politely = <T,>(host: string, task: () => Promise<T>): Promise<T> => {
    const previous = chains.get(host) ?? Promise.resolve();
    const run = previous.then(async () => {
      const wait = (lastAt.get(host) ?? 0) + delay - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        return await task();
      } finally {
        lastAt.set(host, Date.now());
      }
    });
    chains.set(host, run.catch(() => undefined));
    return run;
  };

  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, candidates.length) }, async () => {
      while (next < candidates.length) {
        const c = candidates[next++];
        if (c.urlKind === "google") {
          results.set(c.id, failure(c.url, "구글 중간 링크는 읽을 수 없음"));
        } else {
          let host = "";
          try {
            host = new URL(c.url).host;
          } catch {
            /* 주소가 이상하면 readArticleBody 가 거부한다 */
          }
          results.set(c.id, await politely(host, () => readArticleBody(c.url, deps)));
        }
        opt.onProgress?.(++done, candidates.length);
      }
    }),
  );
  return results;
}
