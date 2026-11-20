// Design Ref: §8 정확도 / Plan SC: SC-2 — 담당자가 채운 검토표(CSV)를 읽어 연결 정확도를 계산한다. (비용 없음)
//
// 실행: npx tsx scripts/accuracy-score.mts review/검토표-....csv
// 검토 칸: '연결 맞음(O/X)' 은 꼭, '판정 맞음(O/X)' 은 과제가 붙은 기사에 적는다. 빈 칸은 아직 검토 안 한 것으로 보고 뺀다.

import { readFile } from "node:fs/promises";
import { scoreReview, TARGET_LINK_ACCURACY, verdict, type Rate } from "../lib/accuracy";

const file = process.argv[2];
if (!file) {
  console.error("사용법: npx tsx scripts/accuracy-score.mts <검토표.csv>");
  process.exit(1);
}

let text: string;
try {
  const bytes = await readFile(file);
  text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
} catch (e) {
  console.error(
    e instanceof TypeError
      ? "✖ 파일을 UTF-8 로 읽을 수 없습니다. 엑셀에서 저장할 때 'CSV UTF-8(쉼표로 분리)' 형식을 고르세요."
      : `✖ 파일을 읽지 못했습니다: ${e instanceof Error ? e.message : e}`,
  );
  process.exit(1);
}

const r = scoreReview(text);
const pct = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
const line = (label: string, x: Rate) => console.log(`${label.padEnd(16)} ${String(x.correct).padStart(3)} / ${String(x.total).padEnd(3)}  ${pct(x.rate).padStart(6)}   (95% 신뢰 구간 ${pct(x.low)} ~ ${pct(x.high)})`);

console.log(`검토표 ${r.rows}줄 중 '연결 맞음'을 채운 줄 ${r.reviewed}개\n`);
console.log("연결 정확도 (SC-2)");
console.log("────────────────────────────────────────────────────────────");
line("전체", r.link);
line(" · 과제를 붙인 기사", r.linkLinked);
line(" · 관련 없음 기사", r.linkUnrelated);
for (const [s, x] of Object.entries(r.byStance)) if (x.total) line(`   - ${s}`, x);
console.log(`\n판정 정확도 (연결이 맞은 기사 중)`);
console.log("────────────────────────────────────────────────────────────");
line("긍정·부정·보류", r.stance);

const v = verdict(r.link);
console.log(`\n목표 ${TARGET_LINK_ACCURACY * 100}% → ${v}`);
if (v === "달성(표본 더 필요)") console.log("  맞은 비율은 목표 이상이지만 표본이 작아 신뢰 구간 아래쪽이 목표보다 낮습니다. 검토를 더 하면 확실해집니다.");
if (v === "미달") console.log("  틀린 기사를 보고 AI 지침(lib/analyze/prompt.ts)이나 모델(OPENAI_MODEL)을 조정하세요.");

if (r.mistakes.length) {
  console.log(`\n연결이 틀린 기사 ${r.mistakes.length}건`);
  for (const m of r.mistakes) console.log(`  #${m.no} [${m.id}] AI: ${m.ai.slice(0, 40)} → 올바른 과제: ${m.correct || "(안 적음)"}${m.memo ? ` · ${m.memo.slice(0, 40)}` : ""}`);
}
if (r.problems.length) {
  console.log(`\n읽지 못한 칸 ${r.problems.length}개 (계산에서 뺐습니다)`);
  for (const p of r.problems.slice(0, 20)) console.log(`  - ${p}`);
}
