// Design Ref: §2.2 ①~⑥ — 실제 기사로 "수집 → 본문 읽기 → AI 분석 → 규칙 검사 → 보고서 → 저장 → 다시 읽기"를
// 처음부터 끝까지 해 보는 시험이다. (OpenAI 사용 비용이 든다)
//
// 실행: npx tsx scripts/save-sample-report.mts [YYYY-MM-DD] [기사 수(기본 6)]
// 저장 위치: .local-storage/sample/reports/날짜.json  (본 저장 공간과 섞이지 않게 sample 폴더에 따로 둔다. git 에 올라가지 않는다)
// 기사 본문은 저장하지 않는다. 키 값은 출력하지 않는다.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeArticle } from "../lib/analyze/analyze";
import { readBodies } from "../lib/collect/body";
import { collectDay, kstDate } from "../lib/collect/collect";
import { naverKeysFromEnv } from "../lib/collect/sources";
import { isValidDate } from "../lib/errors";
import { buildDailyReport } from "../lib/report";
import { buildArticle } from "../lib/rules/article";
import { ReportRepository } from "../lib/storage/reports";
import { DEFAULT_LOCAL_DIR, FileStore } from "../lib/storage/textStore";
import type { Article, NationalTask } from "../lib/types";

const tasks = JSON.parse(readFileSync(new URL("../data/national-tasks.json", import.meta.url), "utf8")) as NationalTask[];
const date = process.argv[2] ?? kstDate(new Date().toISOString());
const count = Math.max(1, Number(process.argv[3] ?? 6));
if (!isValidDate(date) || !Number.isFinite(count)) {
  console.error("사용법: npx tsx scripts/save-sample-report.mts [YYYY-MM-DD] [기사 수]");
  process.exit(1);
}
try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  /* .env 없음 */
}

const startedAt = new Date().toISOString();
console.log(`1) ${date} 기사 후보 수집…`);
const collected = await collectDay(tasks, { date, naver: naverKeysFromEnv() });
const sample = [];
const hosts = new Set<string>();
for (const c of collected.candidates) {
  const host = new URL(c.url).host;
  if (hosts.has(host)) continue; // 서로 다른 언론사에서 한 건씩
  hosts.add(host);
  sample.push(c);
  if (sample.length >= count) break;
}
console.log(`   후보 ${collected.candidates.length}건 중 ${sample.length}건을 처리합니다 (구글 중간 링크는 본문 확인 안 됨으로 남음)`);

console.log("2) 본문 읽기 → 3) AI 분석 → 4) 규칙 검사…");
const bodies = await readBodies(sample, { concurrency: 4 });
const articles: Article[] = [];
for (const c of sample) {
  const b = bodies.get(c.id)!;
  const analysis = b.ok ? await analyzeArticle({ articleTitle: b.title, body: b.text, candidateTaskNos: c.taskNos }) : undefined;
  const built = buildArticle(c, b.ok ? { ok: true, text: b.text } : { ok: false, reason: b.reason }, analysis);
  if (!built.drop) articles.push(built.article);
}

console.log("5) 보고서 만들기 → 6) 저장 → 다시 읽기…");
const report = buildDailyReport({
  date,
  status: collected.failures.length ? "일부 실패" : "완료",
  startedAt,
  completedAt: new Date().toISOString(),
  articles,
  failures: collected.failures,
});

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)), DEFAULT_LOCAL_DIR, "sample");
const repo = new ReportRepository(new FileStore(root));
await repo.saveReport(report);
const back = await repo.getReport(date);
if (back.status !== "found") {
  console.error("✖ 저장한 보고서를 다시 읽지 못했습니다:", back);
  process.exit(1);
}
const same = JSON.stringify(back.value) === JSON.stringify(report);

console.log("\n저장소 확인");
console.log("────────────────────────────────────────────");
console.log(`보관함       : ${repo.storeKind} (${path.relative(process.cwd(), root)}/reports/${date}.json)`);
console.log(`저장 → 읽기  : ${same ? "✔ 저장한 내용과 똑같이 읽힘" : "✖ 내용이 달라짐"}`);
console.log(`상태         : ${back.value.status}`);
const c = back.value.counts;
console.log(`숫자 카드    : 관련 보도 ${c.related} / 긍정 ${c.positive} / 부정 ${c.negative} / 판단 보류 ${c.hold} / (확인 안 된 기사 ${c.unverified})`);
console.log(`기사 ${back.value.articles.length}건, 수집 실패 ${back.value.failures.length}건`);
console.log(`저장된 날짜  : ${(await repo.listReportDates()).join(", ")}`);
for (const a of back.value.articles) {
  console.log(`  - [${a.basis === "본문" ? a.stance : a.basis}] ${a.source} | ${a.title.slice(0, 40)}`);
}
if (!same) process.exit(1);
