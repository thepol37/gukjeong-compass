// Design Ref: §5.1 — 화면용 묶음·필터·정렬(lib/view.ts)을 점검한다. 비용 없음.
// 실행: npx tsx scripts/check-view.mts
import assert from "node:assert/strict";
import { buildView, isFilter, isSort } from "../lib/view";
import { computeCounts } from "../lib/report";
import type { Article } from "../lib/types";

let passed = 0, failed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✔ ${name}`); } catch (e) { failed++; console.log(`  ✖ ${name}\n      ${e instanceof Error ? e.message.split("\n")[0] : e}`); }
}
let n = 0;
const art = (stance: Article["stance"], taskNos: number[], basis: Article["basis"] = "본문"): Article => ({
  id: `a${++n}`, title: `t${n}`, url: "https://x.example/" + n, source: "s", publishedAt: `2026-11-20T0${n % 10}:00:00Z`,
  taskNos: basis === "본문" && stance === "관련 없음" ? [] : taskNos, stance, summary: "", reason: "", response: "", basis, warnings: [],
});
const list = [art("부정", [3]), art("긍정", [3]), art("부정", [3, 10]), art("판단 보류", [10]), art("긍정", [20]), art("관련 없음", []), art("판단 보류", [3], "본문 확인 안 됨"), art("판단 보류", [5], "분석 실패")];

check("전체: 과제별로 묶고, 한 기사가 두 과제에 걸리면 두 묶음에 모두 나온다", () => {
  const v = buildView(list, "전체", "no");
  assert.deepEqual(v.groups.map((g) => [g.taskNo, g.articles.length]), [[3, 3], [10, 2], [20, 1]]);
});
check("숫자 카드와 일치: 묶음의 서로 다른 기사 수 = 관련 보도 수 (확인 안 된 기사는 따로)", () => {
  const v = buildView(list, "전체", "no");
  const ids = new Set(v.groups.flatMap((g) => g.articles.map((a) => a.id)));
  assert.equal(ids.size, computeCounts(list).related);
  assert.equal(v.unverified.length, computeCounts(list).unverified);
  assert.equal(v.unrelated.length, 0);
});
check("부정 많은 순 → 기사 많은 순 → 번호 순으로 정렬한다", () => {
  assert.deepEqual(buildView(list, "전체", "negative").groups.map((g) => g.taskNo), [3, 10, 20]);
  assert.deepEqual(buildView(list, "전체", "count").groups.map((g) => g.taskNo), [3, 10, 20]);
  const more = [...list, art("긍정", [20]), art("긍정", [20]), art("긍정", [20])];
  assert.deepEqual(buildView(more, "전체", "count").groups.map((g) => g.taskNo), [20, 3, 10]);
  assert.deepEqual(buildView(more, "전체", "negative").groups.map((g) => g.taskNo), [3, 10, 20]);
});
check("부정 필터: 부정 기사만, 확인 안 된 기사는 섞지 않는다", () => {
  const v = buildView(list, "부정", "no");
  assert.deepEqual(v.groups.map((g) => [g.taskNo, g.articles.length]), [[3, 2], [10, 1]]);
  assert.equal(v.unverified.length, 0);
});
check("판단 보류 필터: 본문으로 확인된 보류만 (확인 안 된 기사 제외)", () => {
  const v = buildView(list, "판단 보류", "no");
  assert.deepEqual(v.groups.map((g) => [g.taskNo, g.articles.length]), [[10, 1]]);
});
check("관련 없음 필터는 과제 묶음 없이 따로, 확인 안 됨 필터는 그 기사들만", () => {
  const a = buildView(list, "관련 없음", "no");
  assert.equal(a.groups.length, 0); assert.equal(a.unrelated.length, 1);
  const b = buildView(list, "확인 안 됨", "no");
  assert.equal(b.groups.length, 0); assert.equal(b.unverified.length, 2);
});
check("기사가 없어도 오류 없이 빈 결과, 잘못된 필터·정렬 값은 거절", () => {
  const v = buildView([], "전체", "negative");
  assert.deepEqual([v.groups.length, v.unrelated.length, v.unverified.length], [0, 0, 0]);
  assert.equal(isFilter("부정"), true); assert.equal(isFilter("<x>"), false); assert.equal(isFilter(undefined), false);
  assert.equal(isSort("no"), true); assert.equal(isSort("zzz"), false);
});
console.log(`\n${passed} 통과, ${failed} 실패`);
process.exit(failed ? 1 : 0);
