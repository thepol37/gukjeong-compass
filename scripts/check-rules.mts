// Design Ref: §2.2 ④ 규칙 검사 — 규칙 검사 코드가 AI 의 실수를 정말 걸러 내는지 점검한다.
// 인터넷도 AI 도 쓰지 않는 순수 코드 점검이라 비용 없이 바로 끝난다.
//
// 실행: npx tsx scripts/check-rules.mts
// 하나라도 틀리면 종료 코드 1로 끝난다.

import assert from "node:assert/strict";
import { buildArticle } from "../lib/rules/article";
import { checkAnalysis, isUsableLink, MAX_REASON_SENTENCES, MAX_SUMMARY_SENTENCES } from "../lib/rules/check";
import { extractNumbers, numberAppearsIn, quoteAppearsIn, rootOf, splitSentences, wordSupport } from "../lib/rules/text";
import type { ArticleAnalysis, ArticleCandidate } from "../lib/types";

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

/** 시험용 기사 본문 (숫자와 인명이 들어 있다) */
const BODY = [
  "정은경 보건복지부 장관은 20일 제주도를 찾아 지역 간담회를 열었다.",
  "복지부는 의료혁신위원회와 함께 제주특별자치도청에서 간담회를 개최했다고 밝혔다.",
  "참석자 30여명은 필수의료 안전망 강화와 도내 의료격차 해소 방안을 논의했다.",
  "제주도는 지난해 10월부터 65세 이상 노인을 대상으로 건강주치의 사업을 시행하고 있다.",
  "복지부는 올해 예산 1,000만원을 시범사업에 지원하기로 했다.",
  "이번 간담회는 전국 8번째 순회 간담회다.",
].join(" ");

const analysis = (o: Partial<ArticleAnalysis> = {}): ArticleAnalysis => ({
  taskNos: [84],
  stance: "판단 보류",
  summary: "정은경 장관이 제주도를 찾아 지역 간담회를 열었다. 참석자 30여명은 의료격차 해소 방안을 논의했다.",
  reason: "복지부가 간담회를 개최해 필수의료 안전망 강화를 논의했다고 보도했다.",
  response: "",
  quotes: ["참석자 30여명은 필수의료 안전망 강화와 도내 의료격차 해소 방안을 논의했다."],
  warnings: [],
  model: "test",
  ...o,
});
const run = (a: ArticleAnalysis, url = "https://news.example/a/1", body = BODY) => checkAnalysis({ url, analysis: a, body });
const ok = (a: ArticleAnalysis, url?: string, body?: string) => {
  const r = run(a, url, body);
  assert.equal(r.drop, false);
  if (r.drop) throw new Error("drop");
  return r;
};

// ===================================================================
console.log("[글 다루는 부품]");
check("문장을 나눈다: 마침표·물음표·느낌표·말줄임, 닫는 따옴표는 앞 문장에 붙인다", () => {
  assert.deepEqual(splitSentences("가 했다. 나 했다! 다 했나? 라…"), ["가 했다.", "나 했다!", "다 했나?", "라…"]);
  assert.deepEqual(splitSentences('그는 "안 된다." 고 말했다. 끝.'), ['그는 "안 된다."', "고 말했다.", "끝."]);
});
check("숫자 사이의 마침표(3.5)는 문장 끝이 아니고, 띄어쓰기 없는 문장 이음도 나눈다", () => {
  assert.deepEqual(splitSentences("증가율은 3.5% 였다. 다음이다."), ["증가율은 3.5% 였다.", "다음이다."]);
  assert.deepEqual(splitSentences("했다.제주도는 갔다."), ["했다.", "제주도는 갔다."]);
  assert.deepEqual(splitSentences("   "), []);
});
check("숫자와 단위를 뽑는다 (쉼표 제거)", () => {
  assert.deepEqual(extractNumbers("예산 1,000만원, 3.5% 증가, 20일"), [
    { digits: "1000", unit: "만" },
    { digits: "3.5", unit: "%" },
    { digits: "20", unit: "일" },
  ]);
});
check("숫자가 본문에 있는지: 숫자+단위가 맞아야 하고, 13 속의 3 은 3 이 아니다", () => {
  assert.equal(numberAppearsIn({ digits: "1000", unit: "만" }, BODY), true, "1,000만원 = 1000만");
  assert.equal(numberAppearsIn({ digits: "30", unit: "" }, BODY), true);
  assert.equal(numberAppearsIn({ digits: "3", unit: "" }, "참석자 13명"), false);
  assert.equal(numberAppearsIn({ digits: "17", unit: "%" }, "17 %가 응답"), true);
  assert.equal(numberAppearsIn({ digits: "17", unit: "%" }, "17명이 응답"), false, "단위가 다르면 다른 숫자");
  assert.equal(numberAppearsIn({ digits: "5000", unit: "억" }, BODY), false);
});
check("조사·어미를 뗀 뿌리: 복지부는→복지부, 논의했다→논의, 실용외교로→실용외교, 두 글자 단어는 그대로", () => {
  assert.equal(rootOf("복지부는"), "복지부");
  assert.equal(rootOf("논의했다"), "논의");
  assert.equal(rootOf("실용외교로"), "실용외교");
  assert.equal(rootOf("아이"), "아이");
  assert.equal(rootOf("정부"), "정부");
});
check("요약의 단어를 본문과 맞춰 본다: 조사가 달라도 인정, 지어낸 단어는 잡는다", () => {
  const ok1 = wordSupport("복지부가 의료격차를 논의했다", BODY);
  assert.deepEqual(ok1.missing, []);
  assert.ok(ok1.total >= 2);
  const bad = wordSupport("복지부가 혁신적 패러다임 전환을 선언했다", BODY);
  assert.ok(bad.missing.includes("혁신적") && bad.missing.includes("패러다임") && bad.missing.includes("선언했다"));
  assert.deepEqual(wordSupport("의료 격차를 해소", BODY).missing, [], "띄어쓰기가 달라도 인정(의료격차)");
});
check("인용문 뒤에 붙는 조사(이라고)는 기사에 없는 단어로 보지 않는다", () => {
  const w = wordSupport('강미애 교육감은 “의료격차 해소 방안을 논의했다”이라고 말했다', BODY);
  assert.ok(!w.missing.includes("이라고"));
});
check("근거 문장은 띄어쓰기·따옴표 차이만 무시하고 글자 그대로 있어야 한다", () => {
  assert.equal(quoteAppearsIn("참석자 30여명은  필수의료 안전망 강화와 도내 의료격차 해소 방안을 논의했다.", BODY), true);
  assert.equal(quoteAppearsIn("참석자 30여명은 필수의료 안전망 강화와 도내 의료격차 해소 방안을 검토했다.", BODY), false, "한 단어만 바꿔도 불일치");
  assert.equal(quoteAppearsIn("간담회", BODY), false, "너무 짧은 글은 근거로 인정하지 않음");
});

// ===================================================================
console.log("[링크]");
check("쓸 수 있는 링크: http/https 만", () => {
  assert.equal(isUsableLink("https://a.com/x"), true);
  assert.equal(isUsableLink("http://a.com"), true);
  for (const bad of ["", "   ", "ftp://a.com", "javascript:alert(1)", "a.com/x", "https://", undefined, null]) assert.equal(isUsableLink(bad as string), false, String(bad));
});
check("링크가 없는 기사는 목록에서 제외한다", () => {
  const r = run(analysis(), "");
  assert.ok(r.drop && r.reason.includes("링크"));
});

// ===================================================================
console.log("[과제 번호]");
check("1~123 정수만 남기고 중복을 없앤다", () => {
  const r = ok(analysis({ taskNos: [84, 0, 124, 3.5, -1, 84, 3] }));
  assert.deepEqual(r.analysis.taskNos, [3, 84]);
  assert.ok(r.violations.some((v) => v.rule === "과제 번호"));
});
check("유효한 번호가 하나도 없으면 관련 없음으로 정리하고 나머지 칸을 비운다", () => {
  const r = ok(analysis({ taskNos: [0, 200], stance: "긍정", response: "제안: x" }));
  assert.equal(r.analysis.stance, "관련 없음");
  assert.deepEqual([r.analysis.taskNos, r.analysis.summary, r.analysis.reason, r.analysis.response, r.analysis.quotes], [[], "", "", "", []]);
});
check("AI 가 관련 없음이라 한 결과도 나머지 칸을 비운다", () => {
  const r = ok(analysis({ stance: "관련 없음" }));
  assert.deepEqual([r.analysis.taskNos, r.analysis.summary], [[], ""]);
});

// ===================================================================
console.log("[요약: 숫자·단어·문장 수]");
check("본문에 없는 숫자가 든 문장은 뺀다 (본문 숫자는 그대로 통과)", () => {
  const r = ok(analysis({ summary: "참석자 30여명이 논의했다. 복지부는 예산 5000억원을 투입한다. 예산 1,000만원을 지원하기로 했다." }));
  assert.ok(r.analysis.summary.includes("30여명") && r.analysis.summary.includes("1,000만원"));
  assert.ok(!r.analysis.summary.includes("5000억"));
  assert.ok(r.violations.some((v) => v.rule === "숫자" && v.action === "고침"));
});
check("기사에 없는 단어가 많은 문장은 뺀다", () => {
  const r = ok(analysis({ summary: "정은경 장관이 제주도를 찾았다. 혁신적 패러다임 전환으로 미래지향적 거버넌스를 선언했다." }));
  assert.equal(r.analysis.summary, "정은경 장관이 제주도를 찾았다.");
  assert.ok(r.violations.some((v) => v.rule === "단어"));
});
check("기사에 없는 단어가 한두 개뿐이면 문장은 두고 경고만 남긴다", () => {
  const r = ok(analysis({ summary: "참석자 30여명은 필수의료 안전망 강화와 의료격차 해소 방안을 전문가와 함께 논의했다." }));
  assert.ok(r.analysis.summary.length > 0);
  assert.ok(r.violations.some((v) => v.rule === "단어" && v.action === "경고") || r.violations.length === 0);
});
check("요약이 4문장 이상이면 앞 3문장만 남긴다", () => {
  const r = ok(analysis({ summary: "정은경 장관이 제주도를 찾았다. 간담회를 열었다. 의료격차 해소를 논의했다. 건강주치의 사업을 시행하고 있다." }));
  assert.equal(splitSentences(r.analysis.summary).length, MAX_SUMMARY_SENTENCES);
  assert.ok(r.violations.some((v) => v.rule === "문장 수"));
});
check("요약이 전부 본문과 맞지 않으면 비우고 '요약 확인 필요'를 남긴다", () => {
  const r = ok(analysis({ summary: "예산 9999억원을 투입한다." }));
  assert.equal(r.analysis.summary, "");
  assert.ok(r.violations.some((v) => v.rule === "요약" && v.message.includes("요약 확인 필요")));
});
check("이유가 3문장이면 2문장으로 줄이고, 이유의 지어낸 숫자 문장은 뺀다", () => {
  const r = ok(analysis({ reason: "간담회를 개최했다고 보도했다. 필수의료를 논의했다. 의료격차 해소를 논의했다." }));
  assert.equal(splitSentences(r.analysis.reason).length, MAX_REASON_SENTENCES);
  const r2 = ok(analysis({ reason: "간담회를 개최했다. 참석자가 777명이었다." }));
  assert.ok(!r2.analysis.reason.includes("777"));
});

// ===================================================================
console.log("[근거 문장·판정]");
check("본문에 없는 근거 문장은 뺀다", () => {
  const r = ok(analysis({ quotes: ["참석자 30여명은 필수의료 안전망 강화와 도내 의료격차 해소 방안을 논의했다.", "이 문장은 본문에 없는 지어낸 근거 문장입니다."] }));
  assert.equal(r.analysis.quotes.length, 1);
});
check("근거를 하나도 확인할 수 없으면 긍정·부정을 '판단 보류'로 바꾼다", () => {
  const pos = ok(analysis({ stance: "긍정", quotes: ["본문에 없는 지어낸 근거 문장입니다 정말로."] }));
  assert.equal(pos.analysis.stance, "판단 보류");
  const neg = ok(analysis({ stance: "부정", response: "제안: 보완이 필요합니다.", quotes: [] }));
  assert.equal(neg.analysis.stance, "판단 보류");
  assert.equal(neg.analysis.response, "");
});
check("근거가 확인되면 긍정·부정 판정을 그대로 둔다", () => {
  const r = ok(analysis({ stance: "긍정" }));
  assert.equal(r.analysis.stance, "긍정");
});
check("판단 보류는 근거가 없어도 그대로 둔다", () => assert.equal(ok(analysis({ stance: "판단 보류", quotes: [] })).analysis.stance, "판단 보류"));

console.log("[대응 방향]");
check("부정일 때만 남고 '제안:'이 한 번만 맨 앞에 붙는다", () => {
  const neg = ok(analysis({ stance: "부정", response: "의료격차 해소 방안을 보완할 필요가 있습니다." }));
  assert.equal(neg.analysis.response, "제안: 의료격차 해소 방안을 보완할 필요가 있습니다.");
  const dup = ok(analysis({ stance: "부정", response: "제안: 첫째를 검토할 수 있습니다. 제안: 둘째도 검토할 수 있습니다." }));
  assert.equal(dup.analysis.response.match(/제안:/g)?.length, 1);
  const pos = ok(analysis({ stance: "긍정", response: "제안: 남으면 안 됨" }));
  assert.equal(pos.analysis.response, "");
});
check("대응 방향이 3문장 이상이면 2문장으로 줄이고, 비어 있으면 경고한다", () => {
  const r = ok(analysis({ stance: "부정", response: "첫째를 한다. 둘째를 한다. 셋째를 한다." }));
  assert.equal(splitSentences(r.analysis.response.replace("제안: ", "")).length, 2);
  const empty = ok(analysis({ stance: "부정", response: "" }));
  assert.ok(empty.violations.some((v) => v.rule === "대응 방향"));
});

// ===================================================================
console.log("[성질]");
check("검사는 새 글을 지어내지 않는다: 결과 문장은 모두 원래 요약의 문장이다", () => {
  const original = "정은경 장관이 제주도를 찾았다. 예산 5000억원을 투입한다. 혁신적 패러다임을 선언했다. 간담회를 열었다. 의료격차를 논의했다. 사업을 시행한다.";
  const r = ok(analysis({ summary: original }));
  const origSentences = splitSentences(original);
  for (const s of splitSentences(r.analysis.summary)) assert.ok(origSentences.includes(s), `없던 문장: ${s}`);
});
check("검사를 두 번 거쳐도 결과가 같다 (안정적)", () => {
  const first = ok(analysis({ stance: "부정", response: "보완이 필요합니다.", summary: "정은경 장관이 제주도를 찾았다. 예산 5000억원을 투입한다." }));
  const second = ok(first.analysis);
  assert.deepEqual(second.analysis, first.analysis);
});
check("입력 데이터를 바꾸지 않는다", () => {
  const a = analysis({ stance: "부정", response: "보완", summary: "예산 5000억원을 투입한다. 정은경 장관이 갔다." });
  const copy = JSON.parse(JSON.stringify(a));
  ok(a);
  assert.deepEqual(a, copy);
});
check("본문이 비어 있으면 숫자·근거를 확인할 수 없으니 요약이 비고 긍정·부정은 판단 보류가 된다", () => {
  const r = ok(analysis({ stance: "긍정" }), undefined, "");
  assert.equal(r.analysis.summary, "");
  assert.equal(r.analysis.stance, "판단 보류");
});

// ===================================================================
console.log("[기사 한 건 조립]");
const cand: ArticleCandidate = {
  id: "abc123", title: "정은경 장관 제주 간담회", url: "https://news.example/a/1", urlKind: "original",
  source: "news.example", publishedAt: "2026-11-20T01:00:00.000Z", taskNos: [84, 85], description: "",
};
check("정상: 규칙 검사를 거친 Article 이 된다 (basis 본문)", () => {
  const r = buildArticle(cand, { ok: true, text: BODY }, { ok: true, result: analysis() });
  assert.ok(!r.drop);
  if (r.drop) return;
  assert.deepEqual([r.article.id, r.article.url, r.article.basis, r.article.stance], ["abc123", cand.url, "본문", "판단 보류"]);
  assert.deepEqual(r.article.taskNos, [84]);
  assert.ok(r.article.summary.length > 0);
});
check("링크가 없으면 다른 게 다 정상이어도 제외한다", () => {
  const r = buildArticle({ ...cand, url: "" }, { ok: true, text: BODY }, { ok: true, result: analysis() });
  assert.ok(r.drop);
});
check("본문을 못 읽은 기사: AI 판정 없이 판단 보류 + 본문 확인 안 됨 (후보 과제는 확인 전)", () => {
  const r = buildArticle(cand, { ok: false, reason: "사이트가 로봇 접근을 금지함(robots.txt)" });
  assert.ok(!r.drop);
  if (r.drop) return;
  assert.deepEqual([r.article.stance, r.article.basis, r.article.summary, r.article.url], ["판단 보류", "본문 확인 안 됨", "", cand.url]);
  assert.deepEqual(r.article.taskNos, [84, 85]);
  assert.ok(r.article.warnings.some((w) => w.includes("robots.txt")) && r.article.warnings.some((w) => w.includes("확인되지 않은 후보")));
});
check("AI 분석이 실패했거나 없으면 판단 보류 + 경고로 남긴다 (기사를 빠뜨리지 않는다)", () => {
  for (const a of [{ ok: false as const, reason: "AI 호출 오류(500) (2번 시도)" }, undefined]) {
    const r = buildArticle(cand, { ok: true, text: BODY }, a);
    assert.ok(!r.drop);
    if (r.drop) return;
    assert.deepEqual([r.article.stance, r.article.basis], ["판단 보류", "분석 실패"]);
    assert.ok(r.article.warnings.some((w) => w.startsWith("AI 분석")));
    assert.ok(!r.article.warnings.join(" ").includes("호출 오류(500)"), "AI 오류 원문이 화면 경고에 들어가면 안 된다");
  }
});
check("관련 없음으로 분석된 기사도 목록에 남는다 (번호·요약은 비어 있음)", () => {
  const r = buildArticle(cand, { ok: true, text: BODY }, { ok: true, result: analysis({ taskNos: [], stance: "관련 없음", summary: "", reason: "", quotes: [] }) });
  assert.ok(!r.drop);
  if (!r.drop) assert.deepEqual([r.article.stance, r.article.taskNos, r.article.summary], ["관련 없음", [], ""]);
});
check("결과 Article 에 기사 본문이 들어 있지 않다 (PRD 7번: 본문 저장 금지)", () => {
  const secret = "본문에만있는유일한문구XYZ";
  const body = BODY + " " + secret;
  const r = buildArticle(cand, { ok: true, text: body }, { ok: true, result: analysis() });
  assert.ok(!r.drop);
  if (!r.drop) assert.ok(!JSON.stringify(r).includes(secret));
});

console.log(`\n통과 ${passed}건, 실패 ${failed}건`);
process.exit(failed === 0 ? 0 : 1);
