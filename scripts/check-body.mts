// Design Ref: §2.2 ② 본문 읽기, §7 — 기사 본문 읽기 코드의 안전 규칙과 동작을 점검한다.
// 진짜 인터넷에는 접속하지 않고, 가짜 서버(응답)로 여러 상황을 흉내 내어 시험한다.
//
// 실행: npx tsx scripts/check-body.mts
// 하나라도 틀리면 종료 코드 1로 끝난다.

import assert from "node:assert/strict";
import {
  BOT_NAME,
  decodeHtml,
  extractArticle,
  MAX_BODY_CHARS,
  MIN_BODY_CHARS,
  pickCharset,
  stripUiText,
  readArticleBody,
  readBodies,
} from "../lib/collect/body";
import { assertPublicUrl, isPrivateIp, type LookupFn } from "../lib/collect/netguard";
import { checkRobots, isPathAllowed, parseRobots } from "../lib/collect/robots";
import type { ArticleCandidate } from "../lib/types";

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

// ---------- 시험용 가짜 부품 ----------
/** 호스트 이름 → IP 를 가짜로 알려 준다. */
const lookup: LookupFn = async (host) => {
  if (host === "internal.example") return [{ address: "10.0.0.5", family: 4 }];
  if (host === "mixed.example") return [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }];
  if (host === "nowhere.example") throw new Error("ENOTFOUND");
  return [{ address: "93.184.216.34", family: 4 }];
};

type Route = (req: { url: URL; headers: Record<string, string> }) => Response | Promise<Response>;
/** 주소별로 정해 둔 응답을 돌려주는 가짜 fetch. 받은 요청은 calls 에 쌓는다. */
function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: string; headers: Record<string, string>; at: number }[] = [];
  const fn = (async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: url.toString(), headers, at: Date.now() });
    const route = routes[url.pathname === "/robots.txt" ? `${url.host}/robots.txt` : `${url.host}${url.pathname}`] ?? routes[url.pathname];
    if (route) return route({ url, headers });
    if (url.pathname === "/robots.txt") return new Response("", { status: 404 }); // 규칙 파일 없음
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

const html = (body: string, head = "") =>
  new Response(`<html><head><meta charset="utf-8"><title>시험 기사 제목</title>${head}</head><body>${body}</body></html>`, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

const PARA = "정부는 국정과제 점검 회의를 열고 부처별 추진 상황을 확인했다. 참석자들은 일정 지연 과제를 중심으로 대책을 논의했으며 다음 달까지 보완 계획을 제출하기로 했다. ";
const article = (n: number) =>
  `<nav>메뉴 홈 정치 경제 사회</nav><article><h1>시험 기사 제목</h1>${Array.from({ length: n }, () => `<p>${PARA}</p>`).join("")}</article><footer>저작권 안내 무단전재 금지</footer>`;

// ===================================================================
console.log("[내부 주소 차단]");
await check("내부·예약 IPv4 주소는 막는다", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255"]) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
});
await check("내부·예약 IPv6 주소는 막는다 (IPv4 로 감싼 것 포함)", () => {
  for (const ip of ["::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "ff02::1", "64:ff9b::1"]) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
});
await check("NAT64(64:ff9b::) 주소는 안에 든 IPv4 가 공개일 때만 통과한다", () => {
  assert.equal(isPrivateIp("64:ff9b::6812:1edc"), false, "104.18.30.220 은 공개 주소");
  assert.equal(isPrivateIp("64:ff9b::7f00:1"), true, "127.0.0.1 을 숨긴 주소");
  assert.equal(isPrivateIp("64:ff9b::a00:1"), true, "10.0.0.1 을 숨긴 주소");
  assert.equal(isPrivateIp("64:ff9b::a9fe:a9fe"), true, "169.254.169.254 를 숨긴 주소");
  assert.equal(isPrivateIp("64:ff9b:1::1"), true, "지역용 변환 대역");
});
await check("공개 주소는 통과한다", () => {
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(isPrivateIp(ip), false, ip);
  }
});
await check("http/https 가 아닌 주소, 아이디·비밀번호, 이상한 포트는 거부한다", async () => {
  for (const u of ["file:///etc/passwd", "ftp://a.com/x", "http://user:pw@a.com/", "http://a.com:8080/", "javascript:alert(1)", "그냥글자"]) {
    await assert.rejects(() => assertPublicUrl(u, lookup), /주소 거부/, u);
  }
});
await check("localhost·IP 직접 입력·내부 도메인은 거부한다", async () => {
  for (const u of ["http://localhost/", "http://127.0.0.1/", "http://[::1]/", "http://10.0.0.1/", "http://foo.localhost/", "http://printer.local/", "http://internal.example/"]) {
    await assert.rejects(() => assertPublicUrl(u, lookup), /주소 거부/, u);
  }
});
await check("공개·내부 주소가 섞인 도메인도 거부한다", () => assert.rejects(() => assertPublicUrl("http://mixed.example/", lookup), /주소 거부/));
await check("없는 도메인은 '접속 실패'다", () => assert.rejects(() => assertPublicUrl("http://nowhere.example/", lookup), /접속 실패/));
await check("정상 언론사 주소는 통과한다", async () => {
  const u = await assertPublicUrl("https://www.news.example/a/1?x=1", lookup);
  assert.equal(u.hostname, "www.news.example");
});

// ===================================================================
console.log("[robots.txt]");
await check("우리 로봇 이름의 묶음이 * 묶음보다 우선한다", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: GukjeongCompassBot\nDisallow: /private\n", BOT_NAME);
  assert.equal(isPathAllowed(rules, "/news/1"), true);
  assert.equal(isPathAllowed(rules, "/private/x"), false);
});
await check("* 묶음을 쓰고, 빈 Disallow 는 모두 허용이다", () => {
  assert.equal(isPathAllowed(parseRobots("User-agent: *\nDisallow:\n", BOT_NAME), "/a"), true);
  assert.equal(isPathAllowed(parseRobots("User-agent: *\nDisallow: /\n", BOT_NAME), "/a"), false);
});
await check("더 긴(구체적인) 규칙이 이기고, 같으면 Allow 가 이긴다", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /news\nAllow: /news/public\n", BOT_NAME);
  assert.equal(isPathAllowed(rules, "/news/secret"), false);
  assert.equal(isPathAllowed(rules, "/news/public/1"), true);
  const tie = parseRobots("User-agent: *\nDisallow: /a\nAllow: /a\n", BOT_NAME);
  assert.equal(isPathAllowed(tie, "/a"), true);
});
await check("* 와 $ 규칙, 주석을 처리한다", () => {
  const rules = parseRobots("User-agent: * # 모두\nDisallow: /*.pdf$\nDisallow: /tmp*/x # 임시\n", BOT_NAME);
  assert.equal(isPathAllowed(rules, "/a/b.pdf"), false);
  assert.equal(isPathAllowed(rules, "/a/b.pdf?x=1"), true);
  assert.equal(isPathAllowed(rules, "/tmp123/x"), false);
});
await check("robots.txt 가 없으면(404) 허용, 서버 오류·접속 실패면 읽지 않는다", async () => {
  const u = new URL("https://a.example/news/1");
  assert.equal((await checkRobots(u, BOT_NAME, async () => ({ status: 404, text: "" }), new Map())).allowed, true);
  assert.equal((await checkRobots(u, BOT_NAME, async () => ({ status: 503, text: "" }), new Map())).allowed, false);
  assert.equal((await checkRobots(u, BOT_NAME, async () => { throw new Error("x"); }, new Map())).allowed, false);
});
await check("같은 사이트의 robots.txt 는 한 번만 가져온다", async () => {
  let n = 0;
  const cache = new Map();
  const fetcher = async () => { n++; return { status: 200, text: "User-agent: *\nDisallow: /no\n" }; };
  await checkRobots(new URL("https://a.example/1"), BOT_NAME, fetcher, cache);
  const second = await checkRobots(new URL("https://a.example/no/2"), BOT_NAME, fetcher, cache);
  assert.equal(n, 1);
  assert.equal(second.allowed, false);
});

// ===================================================================
console.log("[글자 인코딩·본문 추출]");
await check("헤더·meta 에서 인코딩 이름을 찾는다", () => {
  assert.equal(pickCharset("text/html; charset=EUC-KR", new Uint8Array()), "EUC-KR");
  assert.equal(pickCharset("text/html", new TextEncoder().encode('<meta charset="euc-kr">')), "euc-kr");
  assert.equal(pickCharset(null, new TextEncoder().encode("<html></html>")), "utf-8");
});
const EUCKR = Uint8Array.from(Buffer.from("3c68746d6c3e3c686561643e3c6d65746120636861727365743d226575632d6b72223e3c7469746c653ebdc3c7e820b1e2bbe720c1a6b8f13c2f7469746c653e3c2f686561643e3c626f64793e3c6e61763eb8deb4ba20c8a820c1a4c4a120b0e6c1a63c2f6e61763e3c61727469636c653e3c68313ebdc3c7e820b1e2bbe720c1a6b8f13c2f68313e3c703ec1a4baceb4c220b1b9c1a4b0fac1a620c1a1b0cb20c8b8c0c7b8a620bfadb0ed20bacec3b3bab020c3dfc1f820bbf3c8b2c0bb20c8aec0cec7dfb4d92e20c2fcbcaec0dab5e9c0ba20c0cfc1a420c1f6bfac20b0fac1a6b8a620c1dfbdc9c0b8b7ce20b4ebc3a5c0bb20b3edc0c7c7dfc0b8b8e720b4d9c0bd20b4deb1eec1f620bab8bfcf20b0e8c8b9c0bb20c1a6c3e2c7cfb1e2b7ce20c7dfb4d92e203c2f703e3c703ec1a4baceb4c220b1b9c1a4b0fac1a620c1a1b0cb20c8b8c0c7b8a620bfadb0ed20bacec3b3bab020c3dfc1f820bbf3c8b2c0bb20c8aec0cec7dfb4d92e20c2fcbcaec0dab5e9c0ba20c0cfc1a420c1f6bfac20b0fac1a6b8a620c1dfbdc9c0b8b7ce20b4ebc3a5c0bb20b3edc0c7c7dfc0b8b8e720b4d9c0bd20b4deb1eec1f620bab8bfcf20b0e8c8b9c0bb20c1a6c3e2c7cfb1e2b7ce20c7dfb4d92e203c2f703e3c703ec1a4baceb4c220b1b9c1a4b0fac1a620c1a1b0cb20c8b8c0c7b8a620bfadb0ed20bacec3b3bab020c3dfc1f820bbf3c8b2c0bb20c8aec0cec7dfb4d92e20c2fcbcaec0dab5e9c0ba20c0cfc1a420c1f6bfac20b0fac1a6b8a620c1dfbdc9c0b8b7ce20b4ebc3a5c0bb20b3edc0c7c7dfc0b8b8e720b4d9c0bd20b4deb1eec1f620bab8bfcf20b0e8c8b9c0bb20c1a6c3e2c7cfb1e2b7ce20c7dfb4d92e203c2f703e3c703ec1a4baceb4c220b1b9c1a4b0fac1a620c1a1b0cb20c8b8c0c7b8a620bfadb0ed20bacec3b3bab020c3dfc1f820bbf3c8b2c0bb20c8aec0cec7dfb4d92e20c2fcbcaec0dab5e9c0ba20c0cfc1a420c1f6bfac20b0fac1a6b8a620c1dfbdc9c0b8b7ce20b4ebc3a5c0bb20b3edc0c7c7dfc0b8b8e720b4d9c0bd20b4deb1eec1f620bab8bfcf20b0e8c8b9c0bb20c1a6c3e2c7cfb1e2b7ce20c7dfb4d92e203c2f703e3c2f61727469636c653e3c666f6f7465723ec0fac0dbb1c720bec8b3bb3c2f666f6f7465723e3c2f626f64793e3c2f68746d6c3e", "hex"));
await check("euc-kr 한글 페이지가 깨지지 않는다", () => {
  const text = decodeHtml(EUCKR, "euc-kr");
  assert.ok(text.includes("국정과제 점검 회의") && text.includes("시험 기사 제목"));
});
await check("글자 크기 버튼 같은 화면 부품 글자를 지우고, 본문 문장은 그대로 둔다", () => {
  assert.equal(stripUiText("뉴스 듣기 글자 크기 글자 크기 설정 가 보통 가 크게 가 아주 크게 정부는 점검 회의를 열었다."), "정부는 점검 회의를 열었다.");
  assert.equal(stripUiText("가 가 기사의 본문 내용은 이 글자크기로 변경됩니다. 포천초등학교 앞에서 캠페인을 열었다."), "포천초등학교 앞에서 캠페인을 열었다.");
  assert.equal(stripUiText("이미지 확대보기박종성 대표가 발언하고 있다."), "박종성 대표가 발언하고 있다.");
  const body = "정부는 가계부채 관리 방안을 발표했다. 가 쓰이는 단어도 있다.";
  assert.equal(stripUiText(body), body, "본문 문장이 바뀌면 안 됨");
});
await check("광고·메뉴·바닥글을 빼고 기사 본문과 제목만 뽑는다", () => {
  const r = extractArticle(`<html><head><title>사이트 | 시험 기사 제목</title></head><body>${article(5)}</body></html>`, "https://a.example/1");
  assert.ok(r);
  assert.ok(r.text.includes("국정과제 점검 회의"));
  assert.ok(!r.text.includes("메뉴 홈 정치"), "메뉴가 섞임");
  assert.ok(!r.text.includes("저작권 안내"), "바닥글이 섞임");
  assert.ok(r.title.includes("시험 기사 제목"));
});
await check("본문이 없는 페이지는 null 이거나 아주 짧은 글이다 (짧은 글은 다음 단계에서 걸러진다)", () => {
  const r = extractArticle("<html><body><div>로그인</div></body></html>", "https://a.example/1");
  assert.ok(r === null || r.text.length < MIN_BODY_CHARS);
});

// ===================================================================
console.log("[본문 읽기 (가짜 서버)]");
const base = (routes: Record<string, Route>) => {
  const f = fakeFetch(routes);
  return { f, deps: { fetch: f.fn, lookup, robotsCache: new Map() } };
};

await check("정상 기사: 본문과 제목을 돌려준다 / 우리 로봇임을 밝힌다", async () => {
  const { f, deps } = base({ "/a/1": () => html(article(5)) });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.ok(r.text.length >= 200 && r.text.includes("국정과제 점검 회의"));
    assert.equal(r.truncated, false);
  }
  const page = f.calls.find((c) => c.url.endsWith("/a/1"))!;
  assert.ok(page.headers["User-Agent"].includes(BOT_NAME) && !page.headers["User-Agent"].includes("Mozilla"), "브라우저인 척하면 안 됨");
});
await check("robots.txt 가 금지하면 접속하지 않는다", async () => {
  const { f, deps } = base({
    "news.example/robots.txt": () => new Response("User-agent: *\nDisallow: /a\n", { status: 200 }),
    "/a/1": () => html(article(5)),
  });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.reason.includes("robots"));
  assert.ok(!f.calls.some((c) => c.url.endsWith("/a/1")), "금지된 주소에 접속함");
});
await check("401·402·403 은 '접근 제한', 404 는 '페이지 없음'", async () => {
  for (const status of [401, 402, 403]) {
    const { deps } = base({ "/a/1": () => new Response("x", { status }) });
    const r = await readArticleBody("https://news.example/a/1", deps);
    assert.ok(!r.ok && r.reason.includes("접근 제한"), String(status));
  }
  const { deps } = base({ "/a/1": () => new Response("x", { status: 404 }) });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.ok(!r.ok && r.reason.includes("페이지 없음"));
});
await check("HTML 이 아니면(PDF 등) 읽지 않는다", async () => {
  const { deps } = base({ "/a/1": () => new Response("%PDF", { status: 200, headers: { "content-type": "application/pdf" } }) });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.ok(!r.ok && r.reason.includes("HTML"));
});
await check("본문이 너무 짧으면(유료·로그인 안내) 읽지 못한 것으로 본다", async () => {
  const { deps } = base({ "/a/1": () => html("<article><h1>제목</h1><p>구독 후 이용해 주세요.</p></article>") });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.equal(r.ok, false);
});
await check("내부 주소로 리다이렉트하면 막는다 (속임수 방어)", async () => {
  const { f, deps } = base({ "/a/1": () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }) });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.ok(!r.ok && r.reason.includes("주소 거부"));
  assert.ok(!f.calls.some((c) => c.url.includes("127.0.0.1")), "내부 주소에 접속함");
});
await check("공개 → 내부 도메인으로 리다이렉트해도 막는다", async () => {
  const { deps } = base({ "/a/1": () => new Response(null, { status: 301, headers: { location: "http://internal.example/x" } }) });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.ok(!r.ok && r.reason.includes("주소 거부"));
});
await check("정상 리다이렉트는 따라가고, 끝없는 리다이렉트는 멈춘다", async () => {
  const ok = base({
    "/old": () => new Response(null, { status: 301, headers: { location: "/a/1" } }),
    "/a/1": () => html(article(5)),
  });
  const r = await readArticleBody("https://news.example/old", ok.deps);
  assert.ok(r.ok && r.finalUrl.endsWith("/a/1"));
  const loop = base({ "/a/1": () => new Response(null, { status: 302, headers: { location: "/a/1" } }) });
  const r2 = await readArticleBody("https://news.example/a/1", loop.deps);
  assert.ok(!r2.ok && r2.reason.includes("리다이렉트"));
});
await check("용량이 너무 크면 읽지 않는다", async () => {
  const { deps } = base({ "/a/1": () => new Response("x", { status: 200, headers: { "content-type": "text/html", "content-length": "99999999" } }) });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.ok(!r.ok && r.reason.includes("용량"));
});
await check("시간이 오래 걸리면 '시간 초과'다", async () => {
  const { deps } = base({ "/a/1": () => { throw new DOMException("timeout", "TimeoutError"); } });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.ok(!r.ok && r.reason.includes("시간 초과"));
});
await check("euc-kr 로 된 한글 기사를 읽는다", async () => {
  const { deps } = base({ "/a/1": () => new Response(EUCKR, { status: 200, headers: { "content-type": "text/html; charset=euc-kr" } }) });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.ok(r.ok && r.text.includes("국정과제 점검 회의"), JSON.stringify(r).slice(0, 120));
});
await check("아주 긴 기사는 앞부분만 남기고 truncated 로 알린다", async () => {
  const { deps } = base({ "/a/1": () => html(article(400)) });
  const r = await readArticleBody("https://news.example/a/1", deps);
  assert.ok(r.ok && r.truncated && r.text.length === MAX_BODY_CHARS);
});

// ===================================================================
console.log("[여러 기사 읽기]");
const cand = (id: string, url: string, urlKind: "original" | "google"): ArticleCandidate => ({
  id, title: id, url, urlKind, source: "x", publishedAt: "2026-11-20T00:00:00.000Z", taskNos: [1], description: "",
});
await check("구글 중간 링크는 접속하지 않고 이유만 기록한다", async () => {
  const { f, deps } = base({ "/a/1": () => html(article(5)) });
  const res = await readBodies([cand("g1", "https://news.google.com/rss/articles/xxx", "google"), cand("o1", "https://news.example/a/1", "original")], { deps });
  const g = res.get("g1")!;
  assert.ok(!g.ok && g.reason.includes("구글"));
  assert.equal(res.get("o1")!.ok, true);
  assert.ok(!f.calls.some((c) => c.url.includes("news.google.com")), "구글 링크에 접속함");
});
await check("같은 사이트는 간격을 두고 한 번에 하나씩 읽는다", async () => {
  const { f, deps } = base({ "/a/1": () => html(article(5)), "/a/2": () => html(article(5)), "/a/3": () => html(article(5)) });
  const list = [1, 2, 3].map((n) => cand(`o${n}`, `https://same.example/a/${n}`, "original"));
  await readBodies(list, { deps, concurrency: 3, perHostDelayMs: 120 });
  const times = f.calls.filter((c) => /\/a\/\d$/.test(c.url)).map((c) => c.at).sort((a, b) => a - b);
  assert.equal(times.length, 3);
  assert.ok(times[1] - times[0] >= 110 && times[2] - times[1] >= 110, `간격 ${times[1] - times[0]}ms, ${times[2] - times[1]}ms`);
});
await check("한 기사가 실패해도 나머지는 계속 읽는다", async () => {
  const { deps } = base({ "/ok": () => html(article(5)), "/bad": () => new Response("x", { status: 403 }) });
  const res = await readBodies([cand("b", "https://a.example/bad", "original"), cand("a", "https://b.example/ok", "original")], { deps });
  assert.equal(res.get("b")!.ok, false);
  assert.equal(res.get("a")!.ok, true);
});

console.log(`\n통과 ${passed}건, 실패 ${failed}건`);
process.exit(failed === 0 ? 0 : 1);
