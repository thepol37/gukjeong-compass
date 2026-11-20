// Design Ref: §2.2 ② 본문 읽기 — 실제 기사로 본문 읽기를 시험해 보고, 성공률과 실패 이유를 보여 준다.
//
// 실행: npx tsx scripts/read-bodies.mts [YYYY-MM-DD] [읽을 기사 수(기본 30)]
// 하루치 기사 후보를 모은 뒤, 언론사 원문 링크가 있는 기사 중 서로 다른 언론사를 골라 실제로 읽는다.
// 읽은 본문은 화면에 앞부분만 보여 주고, 파일·저장소에는 어디에도 쓰지 않는다. (PRD 7번)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readBodies } from "../lib/collect/body";
import { collectDay, kstDate } from "../lib/collect/collect";
import { naverKeysFromEnv } from "../lib/collect/sources";
import { isValidDate } from "../lib/errors";
import type { ArticleCandidate, NationalTask } from "../lib/types";

const tasks = JSON.parse(readFileSync(new URL("../data/national-tasks.json", import.meta.url), "utf8")) as NationalTask[];

const date = process.argv[2] ?? kstDate(new Date().toISOString());
const sampleSize = Math.max(1, Number(process.argv[3] ?? 30));
if (!isValidDate(date) || !Number.isFinite(sampleSize)) {
  console.error("사용법: npx tsx scripts/read-bodies.mts [YYYY-MM-DD] [읽을 기사 수]");
  process.exit(1);
}

try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  /* .env 없음 */
}

console.log(`${date} 기사 후보 수집 중…`);
const collected = await collectDay(tasks, { date, naver: naverKeysFromEnv() });
const originals = collected.candidates.filter((c) => c.urlKind === "original");
console.log(`후보 ${collected.candidates.length}건 중 원문 링크 ${originals.length}건`);

// 서로 다른 언론사(호스트)에서 한 건씩 골라 한 사이트에 부담이 가지 않게 한다.
const seenHosts = new Set<string>();
const sample: ArticleCandidate[] = [];
for (const c of originals) {
  const host = new URL(c.url).host;
  if (seenHosts.has(host)) continue;
  seenHosts.add(host);
  sample.push(c);
  if (sample.length >= sampleSize) break;
}

console.log(`서로 다른 언론사 ${sample.length}곳의 기사를 읽습니다…\n`);
const started = Date.now();
const results = await readBodies(sample, { concurrency: 4, perHostDelayMs: 500 });
const seconds = ((Date.now() - started) / 1000).toFixed(1);

const reasons = new Map<string, number>();
let okCount = 0;
let truncatedCount = 0;
let totalChars = 0;
for (const c of sample) {
  const r = results.get(c.id)!;
  const host = new URL(c.url).host.replace(/^www\./, "");
  if (r.ok) {
    okCount++;
    totalChars += r.text.length;
    if (r.truncated) truncatedCount++;
    console.log(`✔ ${host.padEnd(26)} ${String(r.text.length).padStart(5)}자 | ${r.title.slice(0, 28)} | ${r.text.replace(/\n/g, " ").slice(0, 34)}…`);
  } else {
    reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
    console.log(`✖ ${host.padEnd(26)} ${r.reason}`);
  }
}

console.log("\n읽기 결과 요약 (" + seconds + "초)");
console.log("────────────────────────────────────────────");
console.log(`읽기 성공 : ${okCount}/${sample.length}건 (${((okCount / sample.length) * 100).toFixed(0)}%)`);
if (okCount) console.log(`평균 본문 : ${Math.round(totalChars / okCount)}자 (길어서 앞부분만 쓴 기사 ${truncatedCount}건)`);
console.log("못 읽은 이유:");
for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(2)}건  ${reason}`);
if (reasons.size === 0) console.log("  없음");
