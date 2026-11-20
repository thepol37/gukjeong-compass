// Design Ref: §8 정확도 — 표본 고르기·검토표 만들기/읽기·정확도 계산(lib/accuracy.ts)을 점검한다. 비용 없음.
// 실행: npx tsx scripts/check-accuracy.mts
import assert from "node:assert/strict";
import { COLUMNS, parseCsv, pickSample, rateOf, readMark, scoreReview, toReviewCsv, verdict } from "../lib/accuracy";
import { buildDailyReport } from "../lib/report";
import type { Article, Stance } from "../lib/types";

let passed = 0, failed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✔ ${name}`); } catch (e) { failed++; console.log(`  ✖ ${name}\n      ${e instanceof Error ? e.message.split("\n")[0] : e}`); }
}
let n = 0;
const art = (stance: Stance, basis: Article["basis"] = "본문", over: Partial<Article> = {}): Article => ({
  id: `a${++n}`, title: `제목${n}`, url: `https://x.example/${n}`, source: "언론", publishedAt: "2026-11-20T01:00:00Z",
  taskNos: stance === "관련 없음" ? [] : [3], stance, summary: "요약", reason: "이유", response: stance === "부정" ? "제안: 설명" : "", basis, warnings: [], ...over,
});
const report = (date: string, list: Article[]) => buildDailyReport({ date, status: "완료", startedAt: `${date}T00:00:00Z`, articles: list, failures: [] });
const many = (s: Stance, k: number) => Array.from({ length: k }, () => art(s));
const big = [report("2026-11-19", [...many("긍정", 40), ...many("판단 보류", 100), ...many("관련 없음", 150), ...many("부정", 6)]), report("2026-11-20", [...many("판단 보류", 50), art("긍정", "본문 확인 안 됨"), art("긍정", "분석 실패")])];

console.log("[표본 고르기]");
check("요청한 크기만큼, 본문을 읽은 기사만 고른다", () => {
  const s = pickSample(big, 100);
  assert.equal(s.length, 100);
  assert.ok(s.every((x) => x.article.basis === "본문"));
  assert.equal(new Set(s.map((x) => x.article.id)).size, 100, "같은 기사가 두 번 들어감");
});
check("판정마다 최소 5건은 들어간다 (부정이 6건뿐이어도 5건 이상)", () => {
  const s = pickSample(big, 100);
  for (const st of ["긍정", "부정", "판단 보류", "관련 없음"]) assert.ok(s.filter((x) => x.article.stance === st).length >= 5, st);
});
check("같은 보고서·같은 크기면 언제나 같은 표본", () => {
  assert.deepEqual(pickSample(big, 50).map((x) => x.article.id), pickSample(big, 50).map((x) => x.article.id));
});
check("기사가 표본 크기보다 적으면 전부 (본문 확인 안 됨·분석 실패는 제외)", () => {
  assert.equal(pickSample([report("2026-11-20", [art("긍정"), art("부정"), art("부정", "본문 확인 안 됨")])], 100).length, 2);
});

console.log("[검토표]");
check("머리줄 칸 이름과 BOM, 줄 수", () => {
  const csv = toReviewCsv(pickSample(big, 10));
  assert.ok(csv.startsWith("﻿"));
  const rows = parseCsv(csv);
  assert.deepEqual(rows[0], [...COLUMNS]);
  assert.equal(rows.length, 11);
});
check("쉼표·따옴표·줄바꿈이 든 제목도 그대로 되읽힌다", () => {
  const t = '정부, "새 정책" 발표\n둘째 줄';
  const rows = parseCsv(toReviewCsv([{ date: "2026-11-20", article: art("긍정", "본문", { title: t }) }]));
  assert.equal(rows[1][COLUMNS.indexOf("기사 제목")], t);
});
check("엑셀 수식으로 실행될 수 있는 글(=, +, -, @ 로 시작)은 앞에 ' 를 붙인다", () => {
  const rows = parseCsv(toReviewCsv([{ date: "2026-11-20", article: art("긍정", "본문", { title: "=HYPERLINK(\"http://evil\")", source: "@언론" }) }]));
  assert.ok(rows[1][COLUMNS.indexOf("기사 제목")].startsWith("'="));
  assert.ok(rows[1][COLUMNS.indexOf("언론사")].startsWith("'@"));
});
check("AI 연결 과제는 번호와 제목으로, 관련 없음은 (없음)으로", () => {
  const rows = parseCsv(toReviewCsv([{ date: "d", article: art("부정") }, { date: "d", article: art("관련 없음") }]));
  assert.match(rows[1][COLUMNS.indexOf("AI 연결 과제")], /^국정3 .*검찰개혁/);
  assert.equal(rows[2][COLUMNS.indexOf("AI 연결 과제")], "(없음)");
});

console.log("[정확도 계산]");
/** 검토표에 검토 결과를 채워 넣는다 */
function fill(csv: string, marks: [string, string, string?][]): string {
  const rows = parseCsv(csv);
  const L = COLUMNS.indexOf("연결 맞음(O/X)"), F = COLUMNS.indexOf("올바른 과제 번호"), S = COLUMNS.indexOf("판정 맞음(O/X)");
  marks.forEach(([l, s, f], i) => { rows[i + 1][L] = l; rows[i + 1][S] = s; if (f) rows[i + 1][F] = f; });
  return rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n");
}
const items = [art("긍정"), art("부정"), art("판단 보류"), art("관련 없음"), art("관련 없음")].map((a) => ({ date: "2026-11-20", article: a }));
const base = toReviewCsv(items);
check("연결 정확도: 빈 칸은 빼고, 과제 붙인 기사와 관련 없음 기사를 따로도 센다", () => {
  const r = scoreReview(fill(base, [["O", "O"], ["X", "", "5"], ["O", "X"], ["O", ""], ["", ""]]));
  assert.equal(r.reviewed, 4);
  assert.deepEqual([r.link.correct, r.link.total], [3, 4]);
  assert.deepEqual([r.linkLinked.correct, r.linkLinked.total], [2, 3]);
  assert.deepEqual([r.linkUnrelated.correct, r.linkUnrelated.total], [1, 1]);
  assert.equal(r.mistakes.length, 1);
  assert.equal(r.mistakes[0].correct, "5");
});
check("판정 정확도는 연결이 맞은, 과제가 붙은 기사에서만 센다", () => {
  const r = scoreReview(fill(base, [["O", "O"], ["X", "O"], ["O", "X"], ["O", "O"], ["", ""]]));
  assert.deepEqual([r.stance.correct, r.stance.total], [1, 2]);
});
check("O/X 아닌 값은 계산에서 빼고 알려 준다. 소문자·맞음/틀림도 읽는다", () => {
  assert.equal(readMark("o"), true); assert.equal(readMark("틀림"), false); assert.equal(readMark(" "), null); assert.equal(readMark("?"), "invalid");
  const r = scoreReview(fill(base, [["애매", ""], ["o", ""], ["x", ""], ["", ""], ["", ""]]));
  assert.equal(r.reviewed, 2);
  assert.equal(r.problems.length, 1);
});
check("칸 이름이 바뀌었으면 분명한 오류를 낸다", () => {
  assert.throws(() => scoreReview("순번,기사ID\n1,a"), /칸이 없습니다/);
});
check("신뢰 구간과 목표 판정: 20/20 은 '표본 더 필요', 100/100 은 '달성', 90/100 은 '미달'", () => {
  const r20 = rateOf(20, 20);
  assert.equal(r20.rate, 1); assert.ok(r20.low! > 0.8 && r20.low! < 0.9);
  assert.equal(verdict(r20), "달성(표본 더 필요)");
  assert.equal(verdict(rateOf(100, 100)), "달성");
  assert.equal(verdict(rateOf(90, 100)), "미달");
  assert.equal(verdict(rateOf(0, 0)), "검토 없음");
});
console.log(`\n${passed} 통과, ${failed} 실패`);
process.exit(failed ? 1 : 0);
