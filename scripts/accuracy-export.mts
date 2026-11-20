// Design Ref: §8 정확도 / Plan SC: SC-2 — 저장된 보고서에서 표본 기사를 골라 담당자 검토표(CSV)로 내보낸다. (비용 없음, AI 를 부르지 않음)
//
// 실행 예
//   npx tsx scripts/accuracy-export.mts                         최근 보고서 7일치에서 100건
//   npx tsx scripts/accuracy-export.mts 2026-11-19 2026-11-20   그 날짜들에서 100건
//   npx tsx scripts/accuracy-export.mts --size 60 --days 3      최근 3일치에서 60건
//   npx tsx scripts/accuracy-export.mts --dir .local-storage/sample   다른 보관 폴더에서 읽기
//
// 결과: review/검토표-첫날짜_끝날짜-N건.csv  (엑셀로 열어 뒤쪽 칸을 채운다. review/ 는 git 에 올리지 않는다)

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pickSample, toReviewCsv } from "../lib/accuracy";
import { isValidDate } from "../lib/errors";
import { ReportRepository } from "../lib/storage/reports";
import { createStore, FileStore } from "../lib/storage/textStore";
import type { DailyReport } from "../lib/types";

const root = fileURLToPath(new URL("..", import.meta.url));
try {
  process.loadEnvFile(path.join(root, ".env"));
} catch {
  /* .env 없음 */
}

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const size = Number(opt("--size") ?? 100);
const days = Number(opt("--days") ?? 7);
const dir = opt("--dir");
const dates = args;
if (!Number.isInteger(size) || size < 1 || !Number.isInteger(days) || days < 1 || dates.some((d) => !isValidDate(d))) {
  console.error("사용법: npx tsx scripts/accuracy-export.mts [YYYY-MM-DD ...] [--size 100] [--days 7] [--dir 폴더]");
  process.exit(1);
}

const repo = new ReportRepository(dir ? new FileStore(path.resolve(root, dir)) : createStore());
const targets = dates.length ? dates : (await repo.listReportDates()).slice(0, days);
const reports: DailyReport[] = [];
for (const d of targets) {
  const r = await repo.getReport(d);
  if (r.status === "found") reports.push(r.value);
  else console.log(`  - ${d}: 보고서 ${r.status === "missing" ? "없음" : "손상됨"} (건너뜀)`);
}
if (reports.length === 0) {
  console.error(`✖ 읽을 보고서가 없습니다. (보관함: ${repo.storeKind})`);
  process.exit(1);
}

const sample = pickSample(reports, size);
const readable = reports.reduce((n, r) => n + r.articles.filter((a) => a.basis === "본문").length, 0);
const skipped = reports.reduce((n, r) => n + r.articles.filter((a) => a.basis !== "본문").length, 0);
const sorted = reports.map((r) => r.date).sort();
const out = path.join(root, "review", `검토표-${sorted[0]}_${sorted.at(-1)}-${sample.length}건.csv`);
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, toReviewCsv(sample), "utf8");

const by = (s: string) => sample.filter((x) => x.article.stance === s).length;
console.log(`보고서 ${reports.length}개 (${sorted.join(", ")})`);
console.log(`본문을 읽고 판정한 기사 ${readable}건 중 ${sample.length}건을 골랐습니다. (본문 확인 안 됨·분석 실패 ${skipped}건은 AI 판정이 없어 제외)`);
console.log(`  긍정 ${by("긍정")} / 부정 ${by("부정")} / 판단 보류 ${by("판단 보류")} / 관련 없음 ${by("관련 없음")}`);
if (sample.length < 60) console.log("  ※ 표본이 60건보다 적으면 95% 달성 여부를 믿기 어렵습니다. 보고서가 더 쌓이면 다시 내보내세요.");
console.log(`\n검토표: ${path.relative(process.cwd(), out)}`);
console.log("엑셀로 열어 '연결 맞음(O/X)'·'판정 맞음(O/X)' 칸을 채운 뒤 저장하고(CSV 형식 유지), 아래로 계산하세요:");
console.log(`  npx tsx scripts/accuracy-score.mts "${path.relative(process.cwd(), out)}"`);
