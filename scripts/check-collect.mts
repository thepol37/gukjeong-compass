// Design Ref: §2.2 ① 수집 — 기사 수집 코드의 핵심 규칙을 점검한다. (인터넷 연결 없이 바로 끝난다)
//
// 실행: npx tsx scripts/check-collect.mts
// 하나라도 틀리면 종료 코드 1로 끝난다.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildQuery, keywordsOf, subItemsOf, titleHasKeyword, titleMatchesSubItem } from "../lib/collect/keywords";
import { isSameArticle, normalizeTitle, similarity } from "../lib/collect/dedupe";
import { cleanText, fetchNaverNews, naverKeysFromEnv } from "../lib/collect/sources";
import { kstDate } from "../lib/collect/collect";
import type { NationalTask } from "../lib/types";

const tasks = JSON.parse(readFileSync(new URL("../data/national-tasks.json", import.meta.url), "utf8")) as NationalTask[];

let passed = 0;
let failed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✔ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✖ ${name}\n      ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  }
}

console.log("[검색어 만들기]");
check("123개 과제 모두 핵심어가 1개 이상 나온다", () => {
  const empty = tasks.filter((t) => keywordsOf(t.title).length === 0).map((t) => t.no);
  assert.deepEqual(empty, []);
});
check("핵심어는 최대 3개다", () => assert.ok(tasks.every((t) => keywordsOf(t.title).length <= 3)));
check("조사가 떨어진다 (수사와→수사, 분리를→분리)", () => {
  const k = keywordsOf("수사와 기소 분리를 통한 검찰개혁 완성");
  assert.ok(k.includes("수사") && !k.includes("수사와") && !k.includes("분리를"));
});
check("실용외교로 → 실용외교", () => assert.ok(keywordsOf("국익 중심 실용외교로 주변 4국 관계 증진").includes("실용외교")));
check("AI고속도로·에너지고속도로의 '로'는 지킨다", () => {
  assert.ok(keywordsOf("AI 3대 강국 도약을 위한 AI고속도로 구축").includes("AI고속도로"));
  assert.ok(keywordsOf("에너지고속도로의 구축").includes("에너지고속도로"));
});
check("'3대'·'활력있는'·'기반한' 같은 쓸모없는 말은 빠진다", () => {
  const k = [...keywordsOf("AI 3대 강국 도약을 위한 AI고속도로 구축"), ...keywordsOf("충직·유능·청렴에 기반한 활력있는 공직사회 구현")];
  assert.ok(!k.includes("3대") && !k.includes("활력있는") && !k.includes("기반한"));
});
check("'5극3특' 같은 숫자로 시작하는 고유어는 지킨다", () => assert.ok(keywordsOf("‘5극3특’과 중소도시 균형성장").includes("5극3특")));
check("강화·구축 같은 동작 이름은 검색어에서 빠진다", () => assert.ok(!buildQuery("재정운용의 투명성·책임성 강화").includes("강화")));
check("제목에 핵심어가 있는 기사만 통과한다", () => {
  assert.equal(titleHasKeyword("검찰개혁 속도 내나", ["검찰개혁"]), true);
  assert.equal(titleHasKeyword("서해안고속도로 사고", ["AI고속도로"]), false);
});

console.log("[중복 기사 묶기]");
check("[단독] 같은 머리표는 무시한다", () => assert.equal(normalizeTitle("[단독] 검찰개혁 속도"), normalizeTitle("검찰개혁 속도")));
check("주소가 같으면(추적 꼬리표만 달라도) 같은 기사다", () =>
  assert.ok(isSameArticle({ title: "a1", url: "https://x.com/a?id=1&utm_source=n" }, { title: "b2", url: "https://x.com/a?id=1" })));
check("제목이 거의 같은 통신사 기사는 같은 기사다", () =>
  assert.ok(
    isSameArticle(
      { title: "정부, 내년 AI 예산 3조원 투입…GPU 5만장 확보", url: "https://a.com/1" },
      { title: "[종합] 정부 내년 AI 예산 3조원 투입 GPU 5만장 확보", url: "https://b.com/2" },
    ),
  ));
check("제목 뒤에 꼬리표만 붙은 기사는 같은 기사다", () =>
  assert.ok(
    isSameArticle(
      { title: "배정호 iM뱅크 금융지점장 은퇴자는 월 330만원 연금 생애주기별 설계 중요", url: "https://a.com/1" },
      { title: "배정호 iM뱅크 금융지점장 은퇴자는 월 330만원 연금 생애주기별 설계 중요 [로또 당첨 이후]", url: "https://b.com/2" },
    ),
  ));
check("짧은 제목은 포함 관계만으로 같다고 보지 않는다", () =>
  assert.ok(!isSameArticle({ title: "국정과제 점검", url: "https://a.com/1" }, { title: "국정과제 점검 회의 결과 발표 예정", url: "https://b.com/2" })));
check("내용이 다르면 다른 기사다", () =>
  assert.ok(!isSameArticle({ title: "정부, 내년 AI 예산 3조원 투입", url: "https://a.com/1" }, { title: "검찰개혁 법안 국회 본회의 통과", url: "https://b.com/2" })));
check("아주 짧은 제목은 완전히 같을 때만 같은 기사다", () =>
  assert.ok(!isSameArticle({ title: "속보 개혁", url: "https://a.com/1" }, { title: "속보 개헌", url: "https://b.com/2" })));
check("유사도는 0~1 사이다", () => {
  const s = similarity("가나다라마바", "사아자차카타");
  assert.ok(s >= 0 && s <= 1);
});

console.log("[날짜·글자 정리]");
check("한국 시간 날짜: 19일 23:08 UTC → 20일", () => assert.equal(kstDate("2026-11-19T23:08:00Z"), "2026-11-20"));
check("한국 시간 날짜: 20일 14:59 UTC → 20일", () => assert.equal(kstDate("2026-11-20T14:59:00Z"), "2026-11-20"));
check("한국 시간 날짜: 20일 15:00 UTC → 21일", () => assert.equal(kstDate("2026-11-20T15:00:00Z"), "2026-11-21"));
check("HTML 기호를 정리한다", () => assert.equal(cleanText("<b>AI</b> &amp; 로봇 &quot;테스트&quot;"), 'AI & 로봇 "테스트"'));


console.log("[네이버 API 허브]");
check("키 이름은 NAVER_CLIENT_ID / NAVER_CLIENT_SECRET 이다", () => {
  assert.deepEqual(naverKeysFromEnv({ NAVER_CLIENT_ID: " id1 ", NAVER_CLIENT_SECRET: "sec1" }), { id: "id1", secret: "sec1" });
});
check("키가 하나라도 비어 있으면 네이버를 쓰지 않는다", () => {
  assert.equal(naverKeysFromEnv({ NAVER_CLIENT_ID: "id1" }), null);
  assert.equal(naverKeysFromEnv({ NAVER_CLIENT_ID: "", NAVER_CLIENT_SECRET: "s" }), null);
  assert.equal(naverKeysFromEnv({}), null);
});

// 진짜 네이버에 접속하지 않고, 가짜 응답으로 요청 모양과 결과 처리를 확인한다.
const realFetch = globalThis.fetch;
let seen: { url: string; headers: Record<string, string> } | null = null;
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  seen = { url: String(input), headers: (init?.headers ?? {}) as Record<string, string> };
  return new Response(
    JSON.stringify({
      items: [
        { title: "<b>검찰개혁</b> &amp; 속도", originallink: "https://www.example-news.co.kr/a/1", link: "https://n.news.naver.com/1", description: "네이버가 준 설명문", pubDate: "Fri, 20 Nov 2026 01:00:00 +0900" },
        { title: "원문 링크 없는 기사", link: "https://n.news.naver.com/2", description: "x", pubDate: "Fri, 20 Nov 2026 02:00:00 +0900" },
        { title: "날짜가 이상한 기사", originallink: "https://a.com/3", link: "https://n.news.naver.com/3", description: "x", pubDate: "날짜아님" },
      ],
    }),
    { status: 200 },
  );
}) as typeof fetch;
try {
  const items = await fetchNaverNews("검찰개혁", { id: "TEST_ID", secret: "TEST_SECRET" });
  check("새 주소(naverapihub.apigw.ntruss.com/search/v1/news)로 요청한다", () => {
    assert.ok(seen);
    const u = new URL(seen.url);
    assert.equal(u.hostname, "naverapihub.apigw.ntruss.com");
    assert.equal(u.pathname, "/search/v1/news");
    assert.equal(u.searchParams.get("query"), "검찰개혁");
  });
  check("인증 헤더는 X-NCP-APIGW-API-KEY-ID / X-NCP-APIGW-API-KEY 이다", () => {
    assert.ok(seen);
    assert.equal(seen.headers["X-NCP-APIGW-API-KEY-ID"], "TEST_ID");
    assert.equal(seen.headers["X-NCP-APIGW-API-KEY"], "TEST_SECRET");
    assert.equal(seen.headers["X-Naver-Client-Id"], undefined);
  });
  check("언론사 원문 링크(originallink)를 쓰고 종류는 original 이다", () => {
    assert.equal(items[0].url, "https://www.example-news.co.kr/a/1");
    assert.equal(items[0].urlKind, "original");
    assert.equal(items[0].source, "example-news.co.kr");
  });
  check("제목의 HTML 기호가 정리된다", () => assert.equal(items[0].title, "검찰개혁 & 속도"));
  check("네이버 설명문(description)은 가져오지 않는다 (약관 대비)", () => assert.ok(items.every((i) => i.description === "")));
  check("날짜가 이상한 항목은 건너뛴다 / originallink 가 없으면 link 를 쓴다", () => {
    assert.equal(items.length, 2);
    assert.equal(items[1].url, "https://n.news.naver.com/2");
  });
} finally {
  globalThis.fetch = realFetch;
}
console.log("[세부 항목 검색]");
check("123개 과제 모두 주요내용에서 세부 항목을 2개 이상 뽑는다", () => {
  const counts = tasks.map((t) => subItemsOf(t.contents).length);
  assert.ok(counts.every((n) => n >= 2), `2개 미만: ${tasks.filter((t) => subItemsOf(t.contents).length < 2).map((t) => t.no).join(",")}`);
});
check("세부 항목 이름 예: 3번 과제 → 수사·기소 분리, 탈검찰화, 공수처", () => {
  const items = subItemsOf(tasks.find((t) => t.no === 3)!.contents);
  assert.equal(items.length, 3);
  assert.ok(items.some((x) => x.includes("공수처")));
});
check("낫표(「」) 안의 말도 핵심어로 뽑는다", () => {
  assert.ok(keywordsOf("(가칭)「한반도 평화경제 미래비전」 마련").includes("평화경제"));
});
check("세부 항목 거름망: 핵심어 2개 이상이거나 네 글자 이상 핵심어가 있어야 통과", () => {
  assert.equal(titleMatchesSubItem("평화경제특구 지정 법안 통과", ["평화경제특구"]), true);
  assert.equal(titleMatchesSubItem("공공의료 인력 양성 계획 발표", ["공공의료", "인력"]), true);
  assert.equal(titleMatchesSubItem("경찰, 보이스피싱 수사 착수", ["수사", "기소"]), false, "흔한 짧은 말 하나만으로는 통과 못함");
});

console.log(`\n통과 ${passed}건, 실패 ${failed}건`);
process.exit(failed === 0 ? 0 : 1);
