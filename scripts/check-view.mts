// Design Ref: §5.1 — 화면용 묶음·필터·정렬(lib/view.ts)을 점검한다. 비용 없음.
// 화면은 긍정·부정·중립 3가지만 보여 준다. (관련 없음·판정 없는 기사는 숨김)
// 실행: npx tsx scripts/check-view.mts
import assert from "node:assert/strict";
import { computeCounts } from "../lib/report";
import { parseReport, SCHEMA_VERSION } from "../lib/storage/validate";
import type { Article } from "../lib/types";
import { buildView, FILTERS, isFilter, isShown, isSort } from "../lib/view";

let passed = 0, failed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✔ ${name}`); } catch (e) { failed++; console.log(`  ✖ ${name}\n      ${e instanceof Error ? e.message.split("\n")[0] : e}`); }
}
let n = 0;
const art = (stance: Article["stance"], taskNos: number[], basis: Article["basis"] = "본문"): Article => ({
  id: `a${++n}`, title: `t${n}`, url: "https://x.example/" + n, source: "s", publishedAt: `2026-11-20T0${n % 10}:00:00Z`,
  taskNos: basis === "본문" && stance === "관련 없음" ? [] : taskNos, stance, summary: "", reason: "", response: "", basis, warnings: [],
});
const list = [art("부정", [3]), art("긍정", [3]), art("부정", [3, 10]), art("중립", [10]), art("긍정", [20]), art("관련 없음", []), art("중립", [3], "본문 확인 안 됨"), art("중립", [5], "분석 실패")];

check("필터는 전체·긍정·부정·중립 4개뿐", () => {
  assert.deepEqual([...FILTERS], ["전체", "긍정", "부정", "중립"]);
  assert.equal(isFilter("관련 없음"), false);
  assert.equal(isFilter("확인 안 됨"), false);
  assert.equal(isFilter("판단 보류"), false);
});
check("전체: 과제별로 묶고, 한 기사가 두 과제에 걸리면 두 묶음에 모두 나온다", () => {
  const g = buildView(list, "전체", "no");
  assert.deepEqual(g.map((x) => [x.taskNo, x.articles.length]), [[3, 3], [10, 2], [20, 1]]);
});
check("관련 없음·본문 확인 안 됨·분석 실패 기사는 화면에 나오지 않는다", () => {
  const ids = new Set(buildView(list, "전체", "no").flatMap((g) => g.articles.map((a) => a.id)));
  for (const a of list) assert.equal(ids.has(a.id), isShown(a), a.id);
  assert.ok(!buildView(list, "전체", "no").some((g) => g.taskNo === 5), "분석 실패 기사의 과제 5가 묶음에 나오면 안 된다");
});
check("숫자 카드와 일치: 화면 기사 수 = 관련 보도 = 긍정 + 부정 + 중립", () => {
  const ids = new Set(buildView(list, "전체", "no").flatMap((g) => g.articles.map((a) => a.id)));
  const c = computeCounts(list);
  assert.equal(ids.size, c.related);
  assert.equal(c.related, c.positive + c.negative + c.hold);
});
check("부정 많은 순 → 기사 많은 순 → 번호 순으로 정렬한다", () => {
  assert.deepEqual(buildView(list, "전체", "negative").map((g) => g.taskNo), [3, 10, 20]);
  const more = [...list, art("긍정", [20]), art("긍정", [20]), art("긍정", [20])];
  assert.deepEqual(buildView(more, "전체", "count").map((g) => g.taskNo), [20, 3, 10]);
  assert.deepEqual(buildView(more, "전체", "negative").map((g) => g.taskNo), [3, 10, 20]);
});
check("부정·중립 필터: 그 판정의 기사만", () => {
  assert.deepEqual(buildView(list, "부정", "no").map((g) => [g.taskNo, g.articles.length]), [[3, 2], [10, 1]]);
  assert.deepEqual(buildView(list, "중립", "no").map((g) => [g.taskNo, g.articles.length]), [[10, 1]]);
});
check("예전 이름 '판단 보류'로 저장된 보고서도 '중립'으로 읽힌다", () => {
  const old = { schemaVersion: SCHEMA_VERSION, date: "2026-11-20", status: "완료", startedAt: "2026-11-20T00:00:00Z", counts: { related: 1, positive: 0, negative: 0, hold: 1, unverified: 0 }, articles: [{ ...art("중립", [3]), stance: "판단 보류", reason: "사실 전달 위주라 판단 보류로 분류했다. 판단 보류가 맞다." }], failures: [] };
  const r = parseReport(JSON.parse(JSON.stringify(old)));
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.value.articles[0].stance, "중립");
    assert.equal(r.value.articles[0].reason, "사실 전달 위주라 중립으로 분류했다. 중립이 맞다.");
  }
});
check("기사가 없어도 오류 없이 빈 결과, 잘못된 정렬 값은 거절", () => {
  assert.equal(buildView([], "전체", "negative").length, 0);
  assert.equal(isSort("no"), true); assert.equal(isSort("zzz"), false);
});
console.log(`\n${passed} 통과, ${failed} 실패`);
process.exit(failed ? 1 : 0);
