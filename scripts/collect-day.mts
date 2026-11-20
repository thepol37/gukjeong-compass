// Design Ref: §2.2 ① 수집 — 123개 국정과제의 하루치 기사 후보를 실제로 모아 보고 요약을 보여 준다.
//
// 실행: npx tsx scripts/collect-day.mts [YYYY-MM-DD]      (날짜를 생략하면 한국 시간 오늘)
// .env 에 NAVER_CLIENT_ID, NAVER_CLIENT_SECRET 이 있으면 네이버 API 허브도 함께 검색한다. (키 값은 출력하지 않는다)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { collectDay, kstDate } from "../lib/collect/collect";
import { naverKeysFromEnv } from "../lib/collect/sources";
import { isValidDate } from "../lib/errors";
import type { NationalTask } from "../lib/types";

const tasks = JSON.parse(readFileSync(new URL("../data/national-tasks.json", import.meta.url), "utf8")) as NationalTask[];

const date = process.argv[2] ?? kstDate(new Date().toISOString());
if (!isValidDate(date)) {
  console.error(`날짜 형식이 올바르지 않습니다: ${date} (예: 2026-11-20)`);
  process.exit(1);
}

// .env 가 있으면 읽는다. 없어도 괜찮다. (구글 뉴스만 쓰게 된다)
try {
  process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url)));
} catch {
  /* .env 없음 */
}
const naver = naverKeysFromEnv();

console.log(`${date} 기사 수집 시작 (국정과제 ${tasks.length}개, ${naver ? "구글 뉴스 + 네이버 API 허브" : "구글 뉴스만"})`);
let lastPrinted = 0;
const result = await collectDay(tasks, {
  date,
  naver,
  onProgress: (done, total) => {
    if (done - lastPrinted >= 40 || done === total) {
      console.log(`  진행 ${done}/${total}`);
      lastPrinted = done;
    }
  },
});

const s = result.stats;
console.log(`\n수집 결과 (${(s.durationMs / 1000).toFixed(1)}초)`);
console.log("────────────────────────────────────────────");
console.log(`검색한 과제        : ${s.tasksSearched}개 (실패 ${result.failures.length}건)`);
console.log(`기사가 있는 과제    : ${s.tasksWithArticles}개`);
console.log(`검색 결과          : ${s.rawCount}건`);
console.log(` → 기준일 기사      : ${s.sameDayCount}건`);
console.log(` → 제목에 핵심어    : ${s.keywordMatchCount}건`);
console.log(` → 중복 묶은 후보   : ${s.candidateCount}건 (세부 항목 검색으로만 찾은 기사 ${s.subItemOnlyCount}건 포함)`);
console.log(`구글 링크 → 원문 변환 : ${s.googleResolved}건 / ${s.googleTried}건 시도`);
const multi = result.candidates.filter((c) => c.taskNos.length > 1).length;
const original = result.candidates.filter((c) => c.urlKind === "original").length;
console.log(`여러 과제에 걸린 기사: ${multi}건`);
console.log(`언론사 원문 링크     : ${original}건 / 구글 중간 링크 ${s.candidateCount - original}건`);
console.log("────────────────────────────────────────────");
for (const f of result.failures.slice(0, 5)) console.log(`✖ 국정${f.taskNo} 실패: ${f.reason}`);
console.log("최근 후보 10건");
for (const c of result.candidates.slice(0, 10)) {
  console.log(`  [국정${c.taskNos.join(",")}] ${c.source} | ${c.title.slice(0, 48)}`);
}
