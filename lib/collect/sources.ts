// Design Ref: §2.2 ① 수집 / §7 네이버 데이터 취급 원칙 / §10 — 뉴스 검색 서비스에서 기사 목록을 받아 온다.
//   - 구글 뉴스 검색 피드: 키가 필요 없다. 최근 3일 기사를 주지만 언론사 원문 주소는 주지 않는다.
//   - 네이버 API 허브 뉴스 검색: .env 에 키가 있을 때만 쓴다. 언론사 원문 주소(originallink)를 준다.
//     네이버 약관이 검색 결과의 AI 입력·저장을 제한한다는 보도가 있어, 네이버는 "원문 링크 확보"에만 쓰고
//     네이버가 준 설명문(description)은 가져오지 않는다. (제목·링크·시각만 쓴다)
// 이 파일은 "받아 오기"만 하고, 날짜 거르기·중복 제거는 하지 않는다.

import type { UrlKind } from "../types";

/** 검색 서비스가 준 기사 한 건 (가공 전) */
export interface RawNews {
  title: string;
  url: string;
  urlKind: UrlKind;
  source: string;
  /** 게시 시각 (ISO 문자열) */
  publishedAt: string;
  description: string;
}

export interface NaverKeys {
  id: string;
  secret: string;
}

const TIMEOUT_MS = 15_000;
const RETRY_WAIT_MS = 800;

/** 검색 결과에 섞여 오는 HTML 기호와 태그를 걷어낸다. */
export function cleanText(s: string): string {
  return s
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&") // &amp; 는 마지막에 풀어야 &amp;lt; 같은 것이 꼬이지 않는다
    .replace(/\s+/g, " ")
    .trim();
}

/** 실패하면 잠깐 쉬고 한 번만 다시 시도한다. (검색 서비스가 가끔 응답을 놓치기 때문) */
async function fetchWithRetry(url: URL, init: RequestInit = {}): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
      // 서버 오류(5xx)와 너무 잦은 요청(429)만 다시 시도한다. 그 밖의 오류는 바로 알린다.
      if (res.status >= 500 || res.status === 429) throw new Error(`응답 코드 ${res.status}`);
      return res;
    } catch (e) {
      lastError = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, RETRY_WAIT_MS));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("알 수 없는 오류");
}

/** 구글 뉴스 검색 피드에서 기사를 받아 온다. 링크는 구글 중간 링크(google)다. */
export async function fetchGoogleNews(query: string): Promise<RawNews[]> {
  const url = new URL("https://news.google.com/rss/search");
  url.searchParams.set("q", `${query} when:3d`);
  url.searchParams.set("hl", "ko");
  url.searchParams.set("gl", "KR");
  url.searchParams.set("ceid", "KR:ko");

  const res = await fetchWithRetry(url);
  if (!res.ok) throw new Error(`구글 뉴스 오류(${res.status})`);
  const xml = await res.text();

  const items: RawNews[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1];
    const tag = (name: string) => block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? "";

    const source = cleanText(tag("source"));
    let title = cleanText(tag("title"));
    // 구글은 제목 끝에 " - 언론사"를 붙이므로 떼어 내고 언론사는 따로 둔다.
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));

    const link = cleanText(tag("link"));
    const published = new Date(tag("pubDate"));
    if (!title || !link || Number.isNaN(published.getTime())) continue; // 필수 정보가 없으면 건너뛴다

    items.push({
      title,
      url: link,
      urlKind: "google",
      source: source || "출처 미상",
      publishedAt: published.toISOString(),
      description: "",
    });
  }
  return items;
}

/** NAVER API HUB 뉴스 검색 주소 (옛 NAVER Developers Center 의 openapi.naver.com 은 더 이상 쓰지 않는다) */
const NAVER_API_HUB_NEWS_URL = "https://naverapihub.apigw.ntruss.com/search/v1/news";

/** .env 에서 네이버 API 허브 키를 읽는다. 둘 중 하나라도 비어 있으면 null (네이버를 쓰지 않음). */
export function naverKeysFromEnv(env: Record<string, string | undefined> = process.env): NaverKeys | null {
  const id = env.NAVER_CLIENT_ID?.trim();
  const secret = env.NAVER_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
}

/**
 * 네이버 API 허브 뉴스 검색에서 기사를 받아 온다. 링크는 언론사 원문 주소(original)를 우선한다.
 * 인증 헤더 이름은 옛 방식(X-Naver-Client-*)과 다르다.
 */
export async function fetchNaverNews(query: string, keys: NaverKeys): Promise<RawNews[]> {
  const url = new URL(NAVER_API_HUB_NEWS_URL);
  url.searchParams.set("query", query);
  url.searchParams.set("display", "100");
  url.searchParams.set("sort", "date");

  const res = await fetchWithRetry(url, {
    headers: { "X-NCP-APIGW-API-KEY-ID": keys.id, "X-NCP-APIGW-API-KEY": keys.secret },
  });
  if (!res.ok) {
    // 키 값은 오류 문구에 넣지 않는다.
    const hint =
      res.status === 401 || res.status === 403
        ? " - 키 값과 NAVER API HUB 이용 신청(검색 API 선택)을 확인하세요"
        : "";
    throw new Error(`네이버 API 허브 오류(${res.status})${hint}`);
  }
  const data = (await res.json()) as {
    items?: { title: string; originallink?: string; link: string; pubDate: string }[];
  };

  const items: RawNews[] = [];
  for (const it of data.items ?? []) {
    const published = new Date(it.pubDate);
    const title = cleanText(it.title);
    const link = it.originallink || it.link;
    if (!title || !link || Number.isNaN(published.getTime())) continue;
    items.push({
      title,
      url: link,
      urlKind: "original",
      source: hostOf(link),
      publishedAt: published.toISOString(),
      // 네이버가 준 설명문은 가져오지 않는다 (DESIGN.md §7 네이버 데이터 취급 원칙)
      description: "",
    });
  }
  return items;
}

/** 주소에서 언론사 도메인만 꺼낸다. (네이버 API는 언론사 이름을 주지 않아서) */
function hostOf(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return "출처 미상";
  }
}
