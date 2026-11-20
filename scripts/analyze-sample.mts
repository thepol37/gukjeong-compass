// Design Ref: §2.2 ③ AI 분석 + ④ 규칙 검사 — 실제 기사와 실제 OpenAI 로 분석 품질을 시험해 본다. (OpenAI 사용 비용이 든다)
//
// 실행: npx tsx scripts/analyze-sample.mts [YYYY-MM-DD] [분석할 기사 수(기본 12)]
// 흐름: 하루치 기사 후보 수집 → 서로 다른 언론사의 원문 링크 기사 읽기 → AI 분석 → 규칙 검사 → 최종 결과 출력
// (AI 가 처음 낸 결과와, 규칙 검사가 고친 결과가 다르면 "고친 내용"으로 보여 준다)
// 읽은 본문은 메모리에서만 쓰고 어디에도 저장하지 않는다. 키 값은 출력하지 않는다.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { analyzeArticle, modelFromEnv } from "../lib/analyze/analyze";
import { readBodies } from "../lib/collect/body";
import { collectDay, kstDate } from "../lib/collect/collect";
import { naverKeysFromEnv } from "../lib/collect/sources";
import { isValidDate } from "../lib/errors";
import { buildArticle } from "../lib/rules/article";
import type { RuleViolation } from "../lib/rules/check";
import type { Article, ArticleAnalysis, ArticleCandidate, NationalTask } from "../lib/types";

const tasks = JSON.parse(readFileSync(new URL("../data/national-tasks.json", import.meta.url), "utf8")) as NationalTask[];
const date = process.argv[2] ?? kstDate(new Date().toISOString());
const count = Math.max(1, Number(process.argv[3] ?? 12));
if (!isValidDate(date) || !Number.isFinite(count)) {
  console.error("사용법: npx tsx scripts/analyze-sample.mts [YYYY-MM-DD] [분석할 기사 수]");
  process.exit(1);
}
try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  /* .env 없음 */
}

console.log(`${date} 기사 후보 수집 중… (모델: ${modelFromEnv()})`);
const collected = await collectDay(tasks, { date, naver: naverKeysFromEnv() });
const seenHosts = new Set<string>();
const sample: ArticleCandidate[] = [];
for (const c of collected.candidates) {
  if (c.urlKind !== "original") continue;
  const host = new URL(c.url).host;
  if (seenHosts.has(host)) continue;
  seenHosts.add(host);
  sample.push(c);
  if (sample.length >= count) break;
}
console.log(`서로 다른 언론사 ${sample.length}곳의 원문을 읽습니다…`);
const bodies = await readBodies(sample, { concurrency: 4 });

interface Row {
  c: ArticleCandidate;
  title: string;
  body: string;
  a?: ArticleAnalysis;
  reason?: string;
  /** 규칙 검사를 거친 최종 기사 (링크가 없으면 제외라 없다) */
  article?: Article;
  violations?: RuleViolation[];
  dropped?: string;
}
const rows: Row[] = [];
const queue: Row[] = [];
for (const c of sample) {
  const b = bodies.get(c.id);
  if (b?.ok) queue.push({ c, title: b.title, body: b.text });
  else rows.push({ c, title: "", body: "", reason: `본문 확인 안 됨: ${b && !b.ok ? b.reason : "?"}` });
}

console.log(`본문을 읽은 ${queue.length}건을 AI로 분석합니다…\n`);
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (next < queue.length) {
      const row = queue[next++];
      const out = await analyzeArticle({ articleTitle: row.title, body: row.body, candidateTaskNos: row.c.taskNos });
      if (out.ok) row.a = out.result;
      else row.reason = out.reason;
      // 규칙 검사: AI 결과를 약속(PRD 5번)에 맞게 고친다.
      const built = buildArticle(row.c, { ok: true, text: row.body }, out);
      if (built.drop) row.dropped = built.reason;
      else {
        row.article = built.article;
        row.violations = built.violations;
      }
      rows.push(row);
    }
  }),
);

// ---------- 출력 ----------
let inTok = 0;
let outTok = 0;
const stanceCount = new Map<string, number>();
const ruleCount = new Map<string, number>();
let fixed = 0;
for (const r of sample.map((c) => rows.find((x) => x.c.id === c.id)!)) {
  const host = new URL(r.c.url).host.replace(/^www\./, "");
  console.log(`■ ${host} | 후보 국정${r.c.taskNos.join(",")} | ${r.title.slice(0, 40)}`);
  if (!r.a || !r.article) {
    console.log(`   ✖ ${r.reason ?? r.dropped}\n`);
    continue;
  }
  const final = r.article;
  inTok += r.a.usage?.inputTokens ?? 0;
  outTok += r.a.usage?.outputTokens ?? 0;
  stanceCount.set(final.stance, (stanceCount.get(final.stance) ?? 0) + 1);
  console.log(`   판정: ${final.stance}  연결: ${final.taskNos.length ? "국정" + final.taskNos.join(",") : "없음"}${final.stance !== r.a.stance ? `  (AI 원래 판정: ${r.a.stance})` : ""}`);
  if (final.summary) console.log(`   요약: ${final.summary}`);
  if (final.reason) console.log(`   이유: ${final.reason}`);
  if (final.response) console.log(`   대응: ${final.response}`);
  const changes = (r.violations ?? []).filter((v) => v.action !== "경고");
  if (changes.length) fixed++;
  for (const v of r.violations ?? []) {
    ruleCount.set(`${v.rule}/${v.action}`, (ruleCount.get(`${v.rule}/${v.action}`) ?? 0) + 1);
    console.log(`   ${v.action === "경고" ? "⚠ 경고" : "✎ 고친 내용"}: [${v.rule}] ${v.message}`);
  }
  console.log("");
}

const analyzed = sample.filter((c) => rows.find((x) => x.c.id === c.id)?.a).length;
console.log("분석 결과 요약 (규칙 검사 후)");
console.log("────────────────────────────────────────────");
console.log(`대상 ${sample.length}건 → 본문 읽음 ${queue.length}건 → 분석 성공 ${analyzed}건`);
console.log("판정 분포:", [...stanceCount].map(([k, v]) => `${k} ${v}`).join(", ") || "없음");
console.log(`규칙 검사가 고친 기사: ${fixed}건`);
if (ruleCount.size) console.log("걸린 규칙:", [...ruleCount].map(([k, v]) => `${k} ${v}건`).join(", "));
console.log(`AI 사용량: 입력 ${inTok.toLocaleString()} 토큰, 출력 ${outTok.toLocaleString()} 토큰 (기사 1건 평균 입력 ${analyzed ? Math.round(inTok / analyzed).toLocaleString() : 0}, 출력 ${analyzed ? Math.round(outTok / analyzed).toLocaleString() : 0})`);
