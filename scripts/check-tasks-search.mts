// Design Ref: §5.1 ② — 국정과제 검색·거르기(lib/taskSearch.ts)를 실제 123개 데이터로 점검한다. 비용 없음.
// 실행: npx tsx scripts/check-tasks-search.mts
import assert from "node:assert/strict";
import { filterTasks, GOALS, parseGoal } from "../lib/taskSearch";
import { tasks } from "../lib/tasks";

let passed = 0, failed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✔ ${name}`); } catch (e) { failed++; console.log(`  ✖ ${name}\n      ${e instanceof Error ? e.message.split("\n")[0] : e}`); }
}
check("검색어·국정목표가 없으면 123개 전부", () => assert.equal(filterTasks(tasks, "").length, 123));
check("국정목표 5개를 합치면 123개이고 겹치지 않는다", () => {
  const all = GOALS.flatMap((g) => filterTasks(tasks, "", g.no).map((t) => t.no));
  assert.equal(all.length, 123); assert.equal(new Set(all).size, 123);
});
check("번호로 찾는다: '3' 과 '국정3' 은 3번 과제만", () => {
  assert.deepEqual(filterTasks(tasks, "3").map((t) => t.no), [3]);
  assert.deepEqual(filterTasks(tasks, " 국정 3 ").map((t) => t.no), [3]);
  assert.deepEqual(filterTasks(tasks, "123").map((t) => t.no), [123]);
  assert.equal(filterTasks(tasks, "124").length, 0);
});
check("제목으로 찾는다(띄어쓰기 무시)", () => {
  const r = filterTasks(tasks, "검찰 개혁");
  assert.ok(r.length >= 1 && r.every((t) => t.title.replace(/\s/g, "").includes("검찰개혁")));
});
check("부처로 찾는다", () => {
  const r = filterTasks(tasks, "국조실");
  assert.ok(r.length >= 1 && r.every((t) => t.dept.includes("국조실")));
});
check("검색어와 국정목표를 함께 쓰면 둘 다 맞는 것만", () => {
  const r = filterTasks(tasks, "국조실", 1);
  assert.ok(r.every((t) => t.goalNo === 1 && t.dept.includes("국조실")));
  assert.ok(r.length <= filterTasks(tasks, "국조실").length);
});
check("없는 검색어는 빈 결과, 번호 순서를 유지한다", () => {
  assert.equal(filterTasks(tasks, "zzzz없는말").length, 0);
  const nos = filterTasks(tasks, "", 2).map((t) => t.no);
  assert.deepEqual(nos, [...nos].sort((a, b) => a - b));
});
check("goal 값은 1~5 정수만 읽는다", () => {
  assert.equal(parseGoal("3"), 3);
  for (const bad of ["0", "6", "a", "1;2", "", undefined, ["1"]]) assert.equal(parseGoal(bad), undefined);
});
console.log(`\n${passed} 통과, ${failed} 실패`);
process.exit(failed ? 1 : 0);
