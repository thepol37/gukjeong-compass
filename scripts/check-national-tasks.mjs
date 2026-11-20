// Design Ref: §3.1 — 국정과제(NationalTask) 123개 데이터가 약속한 모양인지 점검한다.
// Plan SC: SC-3 — 123대 국정과제 전체가 연결 대상에 들어 있는지 확인한다.
//
// 실행: node scripts/check-national-tasks.mjs
// 오류가 하나라도 있으면 종료 코드 1로 끝난다.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, "..", "data", "national-tasks.json");

// 국정과제 공개본의 국정목표별 과제 수 (국정목표 1~5)
const GOAL_RANGES = [
  { goalNo: 1, name: "국민이 하나되는 정치", from: 1, to: 19 },
  { goalNo: 2, name: "세계를 이끄는 혁신경제", from: 20, to: 48 },
  { goalNo: 3, name: "모두가 잘사는 균형성장", from: 49, to: 71 },
  { goalNo: 4, name: "기본이 튼튼한 사회", from: 72, to: 108 },
  { goalNo: 5, name: "국익 중심의 외교안보", from: 109, to: 123 },
];

const TEXT_FIELDS = ["title", "dept", "goal", "strategy", "objectives", "contents", "effects"];

// PDF에서 글자를 뽑을 때 딸려 들어오기 쉬운 머리말·꼬리말 흔적
const ARTIFACTS = [/이재명정부\s*123대\s*국정과제/, /Ⅲ\.\s*123대\s*국정과제/, /^\d{3}\s+이재명정부/m];

const errors = [];
const warnings = [];
const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

let tasks;
try {
  tasks = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  console.error(`✖ data/national-tasks.json 을 읽지 못했습니다: ${e.message}`);
  process.exit(1);
}

// 1) 개수와 번호
if (!Array.isArray(tasks)) {
  console.error("✖ 최상위가 배열이 아닙니다.");
  process.exit(1);
}
if (tasks.length !== 123) fail(`과제 수가 ${tasks.length}개입니다. (기대: 123개)`);

const nos = tasks.map((t) => t.no);
for (let n = 1; n <= 123; n++) {
  const count = nos.filter((x) => x === n).length;
  if (count === 0) fail(`국정${n} 이(가) 없습니다.`);
  if (count > 1) fail(`국정${n} 이(가) ${count}번 들어 있습니다.`);
}
// 번호 순서가 어긋나면 첫 위치만 알린다. (하나가 빠지면 뒤가 전부 밀려 경고가 쏟아지기 때문)
const firstOutOfOrder = nos.findIndex((n, i) => n !== i + 1);
if (firstOutOfOrder !== -1) {
  warn(`${firstOutOfOrder + 1}번째 항목의 번호가 ${nos[firstOutOfOrder]} 입니다. (번호 순서로 정렬돼 있지 않음)`);
}

// 2) 필드 점검
for (const t of tasks) {
  const label = `국정${t.no}`;
  if (!Number.isInteger(t.no) || t.no < 1 || t.no > 123) fail(`${label}: 번호가 1~123 범위가 아닙니다.`);
  if (!Number.isInteger(t.goalNo) || t.goalNo < 1 || t.goalNo > 5) fail(`${label}: goalNo 가 1~5 가 아닙니다.`);
  for (const f of TEXT_FIELDS) {
    if (typeof t[f] !== "string" || t[f].trim() === "") fail(`${label}: '${f}' 가 비어 있습니다.`);
  }
  // 3) 국정목표 번호와 이름이 PDF 와 맞는지
  const range = GOAL_RANGES.find((r) => t.no >= r.from && t.no <= r.to);
  if (range) {
    if (t.goalNo !== range.goalNo) fail(`${label}: goalNo 가 ${t.goalNo} 입니다. (기대: ${range.goalNo})`);
    if (t.goal !== range.name) fail(`${label}: 국정목표 이름이 '${t.goal}' 입니다. (기대: '${range.name}')`);
  }
  // 4) 글자 뽑기 흔적, 너무 짧은 내용
  for (const f of ["title", "dept"]) {
    if (typeof t[f] === "string" && /\s·|·\s/.test(t[f])) fail(`${label}: '${f}' 의 가운뎃점(·) 주변에 불필요한 띄어쓰기가 있습니다. -> '${t[f]}'`);
  }
  for (const f of ["title", "objectives", "contents", "effects"]) {
    if (typeof t[f] !== "string") continue;
    if (ARTIFACTS.some((re) => re.test(t[f]))) fail(`${label}: '${f}' 에 머리말·꼬리말 흔적이 섞여 있습니다.`);
  }
  if (typeof t.contents === "string" && t.contents.trim().length > 0 && t.contents.length < 80) {
    warn(`${label}: 주요내용이 ${t.contents.length}자로 너무 짧습니다. 잘렸는지 확인하세요.`);
  }
  if (typeof t.title === "string" && t.title.length > 90) warn(`${label}: 제목이 ${t.title.length}자로 깁니다.`);
}

// 5) 국정목표별 개수 (PDF: 19 / 29 / 23 / 37 / 15)
for (const r of GOAL_RANGES) {
  const n = tasks.filter((t) => t.goalNo === r.goalNo).length;
  const want = r.to - r.from + 1;
  if (n !== want) fail(`국정목표 ${r.goalNo}(${r.name}): ${n}개입니다. (기대: ${want}개)`);
}

// 결과 출력
console.log("국정과제 데이터 점검");
console.log("────────────────────────────");
console.log(`과제 수      : ${tasks.length}개 (기대 123개)`);
for (const r of GOAL_RANGES) {
  const n = tasks.filter((t) => t.goalNo === r.goalNo).length;
  console.log(`국정목표 ${r.goalNo}    : ${String(n).padStart(2)}개  ${r.name}`);
}
const depts = new Set(tasks.map((t) => t.dept));
console.log(`주관부처 표기 : ${depts.size}종`);
console.log("────────────────────────────");
warnings.forEach((w) => console.log(`⚠ ${w}`));
errors.forEach((e) => console.log(`✖ ${e}`));
if (errors.length === 0) {
  console.log(`✔ 통과 (경고 ${warnings.length}건)`);
} else {
  console.log(`✖ 실패: 오류 ${errors.length}건, 경고 ${warnings.length}건`);
  process.exit(1);
}
