// Design Ref: §3.3 저장 위치 — 결과 저장소(보고서 저장·불러오기·검증·정리)를 점검한다.
// 인터넷도 실제 Vercel 도 쓰지 않는다. 임시 폴더와 가짜 Blob 으로 시험한다. (비용 없음)
//
// 실행: npx tsx scripts/check-storage.mts
// 하나라도 틀리면 종료 코드 1로 끝난다.

import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildDailyReport, computeCounts } from "../lib/report";
import { ReportRepository, REPORT_RETENTION_DAYS } from "../lib/storage/reports";
import { assertSafePath, createStore, DEFAULT_LOCAL_DIR, FileStore, StorageError, VercelBlobStore, type BlobSdk } from "../lib/storage/textStore";
import { parseProgress, parseReport, SCHEMA_VERSION } from "../lib/storage/validate";
import type { Article, ArticleCandidate, DailyReport, RunProgress } from "../lib/types";

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ✔ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✖ ${name}\n      ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  }
}

// ---------- 시험용 데이터 ----------
const article = (o: Partial<Article> = {}): Article => ({
  id: "a1", title: "시험 기사", url: "https://news.example/a/1", source: "news.example", publishedAt: "2026-11-20T01:00:00.000Z",
  taskNos: [84], stance: "판단 보류", summary: "요약입니다.", reason: "이유입니다.", response: "", basis: "본문", warnings: [], ...o,
});
const report = (date = "2026-11-20", articles: Article[] = [article()]): DailyReport =>
  buildDailyReport({ date, status: "완료", startedAt: `${date}T18:00:00.000Z`, completedAt: `${date}T19:00:00.000Z`, articles, failures: [{ taskNo: 5, reason: "검색 실패" }] });
const cand: ArticleCandidate = {
  id: "c1", title: "후보", url: "https://news.example/c/1", urlKind: "original", source: "news.example", publishedAt: "2026-11-20T01:00:00.000Z", taskNos: [84], description: "",
};
const progress = (o: Partial<RunProgress> = {}): RunProgress => ({
  date: "2026-11-20", stage: "분석", startedAt: "2026-11-20T18:00:00.000Z", updatedAt: "2026-11-20T18:10:00.000Z",
  candidates: [cand], nextIndex: 0, articles: [], failures: [], ...o,
});
const tmpDir = () => mkdtemp(path.join(os.tmpdir(), "gukjeong-storage-"));
const withStore = async (fn: (store: FileStore, dir: string) => Promise<void>) => {
  const dir = await tmpDir();
  try {
    await fn(new FileStore(dir), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

/** 메모리에서 흉내 내는 가짜 Vercel Blob. 호출 기록과 페이지 넘김(2개씩)을 갖췄다. */
function fakeBlob(opts: { failWith?: Error } = {}) {
  const files = new Map<string, string>();
  const calls: { fn: string; args: unknown[] }[] = [];
  const sdk = {
    put: async (p: string, body: string, o: unknown) => {
      calls.push({ fn: "put", args: [p, body, o] });
      if (opts.failWith) throw opts.failWith;
      files.set(p, String(body));
      return {} as never;
    },
    get: async (p: string, o: unknown) => {
      calls.push({ fn: "get", args: [p, o] });
      const text = files.get(p);
      if (text === undefined) return null;
      return { statusCode: 200, stream: new Response(text).body, headers: new Headers(), blob: {} } as never;
    },
    list: async (o: { prefix?: string; cursor?: string }) => {
      calls.push({ fn: "list", args: [o] });
      const all = [...files.keys()].filter((k) => k.startsWith(o.prefix ?? "")).sort();
      const start = o.cursor ? Number(o.cursor) : 0;
      const page = all.slice(start, start + 2);
      const hasMore = start + 2 < all.length;
      return { blobs: page.map((pathname) => ({ pathname })), hasMore, cursor: hasMore ? String(start + 2) : undefined } as never;
    },
    del: async (p: string, o: unknown) => {
      calls.push({ fn: "del", args: [p, o] });
      files.delete(p);
    },
  } as unknown as BlobSdk;
  return { sdk, files, calls };
}

// ===================================================================
console.log("[경로 안전]");
await check("안전한 경로만 허용한다", () => {
  for (const ok of ["reports/2026-11-20.json", "progress/a.json", "a", "A_b-c.d/e.f"]) assertSafePath(ok);
  for (const bad of ["../x", "/etc/passwd", "reports/../../x", "a//b", "", "a b", "reports/한글.json", ".hidden", "a/.hidden", "x".repeat(300), "a/", "a\\b", "a..b"]) {
    assert.throws(() => assertSafePath(bad), StorageError, JSON.stringify(bad));
  }
});
await check("로컬 보관함은 폴더 밖 경로를 읽기·쓰기·지우기 모두 거부하고 아무것도 만들지 않는다", () =>
  withStore(async (store, dir) => {
    for (const bad of ["../escape.txt", "/etc/passwd", "reports/../../escape.txt"]) {
      await assert.rejects(() => store.write(bad, "x"), StorageError);
      await assert.rejects(() => store.read(bad), StorageError);
      await assert.rejects(() => store.remove(bad), StorageError);
    }
    await assert.rejects(access(path.join(path.dirname(dir), "escape.txt")), /ENOENT/);
  }));

// ===================================================================
console.log("[로컬 폴더 보관함]");
await check("저장·읽기·덮어쓰기·삭제, 없는 파일은 null, 없는 파일 삭제는 오류가 아니다", () =>
  withStore(async (store) => {
    assert.equal(await store.read("reports/x.json"), null);
    await store.write("reports/x.json", "첫째");
    assert.equal(await store.read("reports/x.json"), "첫째");
    await store.write("reports/x.json", "둘째 한글 ✓");
    assert.equal(await store.read("reports/x.json"), "둘째 한글 ✓");
    await store.remove("reports/x.json");
    assert.equal(await store.read("reports/x.json"), null);
    await store.remove("reports/없는파일.json".replace("없는파일", "nofile"));
  }));
await check("목록: 접두어로 찾고, 폴더가 없으면 빈 목록, 임시 파일은 보이지 않는다", () =>
  withStore(async (store, dir) => {
    assert.deepEqual(await store.list("reports/"), []);
    await store.write("reports/a.json", "1");
    await store.write("reports/b.json", "2");
    await store.write("progress/a.json", "3");
    assert.deepEqual((await store.list("reports/")).sort(), ["reports/a.json", "reports/b.json"]);
    await mkdir(path.join(dir, "reports"), { recursive: true });
    await import("node:fs/promises").then((fs) => fs.writeFile(path.join(dir, "reports", "c.json.tmp-1-abc"), "임시"));
    assert.deepEqual((await store.list("reports/")).sort(), ["reports/a.json", "reports/b.json"]);
  }));
await check("저장 뒤에 임시 파일이 남지 않고, 동시에 같은 파일을 덮어써도 깨지지 않는다", () =>
  withStore(async (store, dir) => {
    const values = Array.from({ length: 20 }, (_, i) => `값-${i}-` + "가".repeat(5000));
    await Promise.all(values.map((v) => store.write("reports/same.json", v)));
    const final = await store.read("reports/same.json");
    assert.ok(final !== null && values.includes(final), "저장된 내용이 온전한 값 중 하나가 아님");
    const files = await readdir(path.join(dir, "reports"));
    assert.deepEqual(files, ["same.json"]);
  }));

// ===================================================================
console.log("[보고서 모양 검증]");
await check("정상 보고서·진행 상태는 통과한다", () => {
  const doc = { schemaVersion: SCHEMA_VERSION, ...report() };
  assert.equal(parseReport(doc).ok, true);
  assert.equal(parseProgress({ schemaVersion: SCHEMA_VERSION, ...progress() }).ok, true);
});
await check("모양이 틀린 보고서는 이유와 함께 거부한다", () => {
  const good = { schemaVersion: SCHEMA_VERSION, ...report() };
  const clone = (): Doc => JSON.parse(JSON.stringify(good));
  type Doc = { schemaVersion: number; date: string; status: string; counts: Record<string, number>; articles: Record<string, unknown>[]; failures: unknown[] };
  const cases: [string, (d: Doc) => void, string][] = [
    ["버전이 다름", (d) => (d.schemaVersion = 99), "버전"],
    ["날짜가 이상함", (d) => (d.date = "2026-02-30"), "date"],
    ["상태가 이상함", (d) => (d.status = "끝"), "status"],
    ["counts 에 unverified 가 없음", (d) => delete d.counts.unverified, "counts"],
    ["counts 가 음수", (d) => (d.counts.related = -1), "counts"],
    ["기사 판정이 이상함", (d) => (d.articles[0].stance = "아주좋음"), "articles[0].stance"],
    ["기사 링크가 없음", (d) => (d.articles[0].url = ""), "articles[0].url"],
    ["기사 링크가 javascript:", (d) => (d.articles[0].url = "javascript:alert(1)"), "articles[0].url"],
    ["국정과제 번호가 124", (d) => (d.articles[0].taskNos = [124]), "taskNos"],
    ["basis 가 이상함", (d) => (d.articles[0].basis = "추측"), "basis"],
    ["warnings 가 글 목록이 아님", (d) => (d.articles[0].warnings = [1]), "warnings"],
    ["failures 모양이 이상함", (d) => (d.failures = [{ taskNo: "5" }]), "failures"],
  ];
  for (const [name, mutate, expect] of cases) {
    const d = clone();
    mutate(d);
    const r = parseReport(d);
    assert.equal(r.ok, false, name);
    if (!r.ok) assert.ok(r.reason.includes(expect), `${name}: 이유에 '${expect}' 없음 → ${r.reason}`);
  }
  for (const bad of [null, [], "text", 5]) assert.equal(parseReport(bad).ok, false);
});
await check("진행 상태: nextIndex 가 후보 수보다 크면 거부한다", () => {
  const r = parseProgress({ schemaVersion: SCHEMA_VERSION, ...progress({ nextIndex: 2 }) });
  assert.ok(!r.ok && r.reason.includes("nextIndex"));
  assert.equal(parseProgress({ schemaVersion: SCHEMA_VERSION, ...progress({ nextIndex: 1 }) }).ok, true, "끝까지 처리한 경우(=후보 수)는 정상");
});

// ===================================================================
console.log("[숫자 세기]");
await check("관련 보도는 연결이 확인된 기사만, 확인 안 된 기사는 따로 센다", () => {
  const list = [
    article({ id: "1", stance: "긍정" }),
    article({ id: "2", stance: "긍정" }),
    article({ id: "3", stance: "부정" }),
    article({ id: "4", stance: "판단 보류" }),
    article({ id: "5", stance: "관련 없음", taskNos: [] }),
    article({ id: "6", stance: "판단 보류", basis: "본문 확인 안 됨" }),
    article({ id: "7", stance: "판단 보류", basis: "분석 실패" }),
  ];
  assert.deepEqual(computeCounts(list), { related: 4, positive: 2, negative: 1, hold: 1, unverified: 2 });
  assert.deepEqual(computeCounts([]), { related: 0, positive: 0, negative: 0, hold: 0, unverified: 0 });
});
await check("보고서는 숫자를 기사에서 직접 세고, 최근 기사부터 정렬하며, 입력을 바꾸지 않는다", () => {
  const input = [article({ id: "old", publishedAt: "2026-11-19T00:00:00.000Z" }), article({ id: "new", publishedAt: "2026-11-20T05:00:00.000Z", stance: "부정" })];
  const copy = JSON.stringify(input);
  const r = buildDailyReport({ date: "2026-11-20", status: "완료", startedAt: "2026-11-20T00:00:00.000Z", articles: input, failures: [] });
  assert.deepEqual(r.articles.map((a) => a.id), ["new", "old"]);
  assert.deepEqual(r.counts, { related: 2, positive: 0, negative: 1, hold: 1, unverified: 0 });
  assert.equal(JSON.stringify(input), copy);
  assert.equal("completedAt" in r, false);
});

// ===================================================================
console.log("[보고서 저장소 (로컬 폴더)]");
await check("저장한 보고서를 그대로 다시 읽는다 / 없는 날짜는 missing", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    assert.deepEqual(await repo.getReport("2026-11-20"), { status: "missing" });
    const r = report();
    await repo.saveReport(r);
    const got = await repo.getReport("2026-11-20");
    assert.equal(got.status, "found");
    if (got.status === "found") assert.deepEqual(got.value, r);
  }));
await check("같은 날짜를 다시 저장하면 덮어쓴다", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    await repo.saveReport(report("2026-11-20", [article({ id: "first" })]));
    await repo.saveReport(report("2026-11-20", [article({ id: "second" }), article({ id: "third" })]));
    const got = await repo.getReport("2026-11-20");
    assert.ok(got.status === "found" && got.value.articles.length === 2 && got.value.articles.some((a) => a.id === "second"));
  }));
await check("깨진 파일·옛 버전 파일은 '손상됨'으로 알려 주고, 오류를 던지지 않는다", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    await store.write("reports/2026-11-20.json", "{ 이건 JSON 이 아님");
    const a = await repo.getReport("2026-11-20");
    assert.ok(a.status === "corrupted" && a.reason.includes("JSON"));
    await store.write("reports/2026-11-19.json", JSON.stringify({ ...report("2026-11-19"), schemaVersion: 0 }));
    const b = await repo.getReport("2026-11-19");
    assert.ok(b.status === "corrupted" && b.reason.includes("버전"));
  }));
await check("모양이 틀린 보고서는 저장하지 않는다 (아무것도 쓰지 않음)", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    const bad = report();
    (bad.articles[0] as { stance: string }).stance = "아주좋음";
    await assert.rejects(() => repo.saveReport(bad), (e: Error) => e instanceof StorageError && e.message.includes("저장하지 않았습니다"));
    assert.deepEqual(await store.list("reports/"), []);
  }));
await check("날짜 형식이 틀리면 거부한다 (경로로 쓰이기 전에)", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    for (const bad of ["abc", "2026-02-30", "../x", "2026-11-20/../../a", ""]) {
      await assert.rejects(() => repo.getReport(bad), StorageError, bad);
      await assert.rejects(() => repo.deleteReport(bad), StorageError, bad);
    }
  }));
await check("날짜 목록은 최근 날짜가 앞이고, 날짜 모양이 아닌 파일은 무시한다", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    for (const d of ["2026-11-18", "2026-11-20", "2026-11-19"]) await repo.saveReport(report(d));
    await store.write("reports/notes.txt", "x");
    await store.write("reports/2026-13-40.json", "{}");
    assert.deepEqual(await repo.listReportDates(), ["2026-11-20", "2026-11-19", "2026-11-18"]);
  }));
await check("진행 상태도 저장·읽기·삭제된다", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    assert.deepEqual(await repo.getProgress("2026-11-20"), { status: "missing" });
    const p = progress({ candidates: [cand, { ...cand, id: "c2", url: "https://news.example/c/2" }], nextIndex: 1, articles: [article()] });
    await repo.saveProgress(p);
    const got = await repo.getProgress("2026-11-20");
    assert.ok(got.status === "found");
    if (got.status === "found") assert.deepEqual(got.value, p);
    await repo.deleteProgress("2026-11-20");
    assert.deepEqual(await repo.getProgress("2026-11-20"), { status: "missing" });
  }));
await check("저장된 파일에 기사 본문이 없다 (Article 에 본문 칸이 없고, 저장 형식 버전이 붙는다)", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    await repo.saveReport(report());
    const text = (await store.read("reports/2026-11-20.json"))!;
    const doc = JSON.parse(text);
    assert.equal(doc.schemaVersion, SCHEMA_VERSION);
    for (const a of doc.articles) assert.deepEqual(Object.keys(a).sort(), ["basis", "id", "publishedAt", "reason", "response", "source", "stance", "summary", "taskNos", "title", "url", "warnings"]);
  }));

// ===================================================================
console.log("[오래된 보고서 지우기]");
await check(`보관 기간(기본 ${REPORT_RETENTION_DAYS}일)이 지난 보고서·진행 상태만 지운다`, () =>
  withStore(async (store) => {
    // 지금 = 2026-11-20 (한국 시간). 21일 전 = 2026-10-30 → 그보다 이전만 삭제
    const repo = new ReportRepository(store, () => new Date("2026-11-20T03:00:00Z"));
    for (const d of ["2026-10-28", "2026-10-29", "2026-10-30", "2026-11-19", "2026-11-20"]) await repo.saveReport(report(d));
    await repo.saveProgress(progress({ date: "2026-10-01" }));
    await repo.saveProgress(progress({ date: "2026-11-20" }));
    const deleted = await repo.pruneReports();
    assert.deepEqual(deleted, ["2026-10-01", "2026-10-28", "2026-10-29"]);
    assert.deepEqual(await repo.listReportDates(), ["2026-11-20", "2026-11-19", "2026-10-30"]);
    assert.equal((await repo.getProgress("2026-11-20")).status, "found", "오늘 진행 상태는 남음");
  }));
await check("한국 시간 기준으로 '오늘'을 정하고, 오늘 보고서는 어떤 경우에도 지우지 않는다", () =>
  withStore(async (store) => {
    // UTC 11-19 16:00 = 한국 11-20 01:00
    const repo = new ReportRepository(store, () => new Date("2026-11-19T16:00:00Z"));
    for (const d of ["2026-11-18", "2026-11-19", "2026-11-20"]) await repo.saveReport(report(d));
    const deleted = await repo.pruneReports(1); // 기준일 = 한국 오늘(11-20) - 1일 = 11-19 → 11-18 만 삭제
    assert.deepEqual(deleted, ["2026-11-18"]);
    assert.ok((await repo.listReportDates()).includes("2026-11-20"));
  }));
await check("보관 기간이 1 미만이거나 정수가 아니면 거부한다 (실수로 전부 지우지 못하게)", () =>
  withStore(async (store) => {
    const repo = new ReportRepository(store);
    await repo.saveReport(report());
    for (const bad of [0, -1, 1.5, NaN]) await assert.rejects(() => repo.pruneReports(bad), StorageError, String(bad));
    assert.equal((await repo.listReportDates()).length, 1);
  }));

// ===================================================================
console.log("[Vercel Blob 보관함 (가짜 Blob)]");
await check("저장: 비공개·덮어쓰기 허용·주소 고정·JSON 형식으로 올린다", async () => {
  const { sdk, calls } = fakeBlob();
  await new VercelBlobStore({ token: "TEST_TOKEN", sdk }).write("reports/2026-11-20.json", "{}");
  const [p, body, o] = calls[0].args as [string, string, Record<string, unknown>];
  assert.deepEqual([calls[0].fn, p, body], ["put", "reports/2026-11-20.json", "{}"]);
  assert.deepEqual(o, { access: "private", token: "TEST_TOKEN", allowOverwrite: true, addRandomSuffix: false, contentType: "application/json; charset=utf-8" });
});
await check("공개 보관함으로 설정하면 access 가 public 으로 간다", async () => {
  const { sdk, calls } = fakeBlob();
  const store = new VercelBlobStore({ token: "T", access: "public", sdk });
  await store.write("a.json", "x");
  await store.read("a.json");
  assert.equal((calls[0].args[2] as { access: string }).access, "public");
  assert.equal((calls[1].args[1] as { access: string }).access, "public");
});
await check("읽기: 있으면 글을 돌려주고, 없으면(null·BlobNotFoundError) null 이다", async () => {
  const { sdk, files } = fakeBlob();
  const store = new VercelBlobStore({ token: "T", sdk });
  files.set("reports/a.json", "내용 ✓");
  assert.equal(await store.read("reports/a.json"), "내용 ✓");
  assert.equal(await store.read("reports/none.json"), null);
  const notFound = Object.assign(new Error("없음"), { name: "BlobNotFoundError" });
  const throwing = new VercelBlobStore({ token: "T", sdk: { ...sdk, get: async () => { throw notFound; } } as BlobSdk });
  assert.equal(await throwing.read("reports/a.json"), null);
});
await check("목록: 여러 페이지를 끝까지 이어서 가져온다", async () => {
  const { sdk, files, calls } = fakeBlob();
  const store = new VercelBlobStore({ token: "T", sdk });
  for (const n of ["a", "b", "c", "d", "e"]) files.set(`reports/${n}.json`, "x");
  files.set("progress/z.json", "x");
  assert.deepEqual((await store.list("reports/")).sort(), ["reports/a.json", "reports/b.json", "reports/c.json", "reports/d.json", "reports/e.json"]);
  assert.equal(calls.filter((c) => c.fn === "list").length, 3);
});
await check("삭제: del 을 부르고, 이미 없는 것은 오류가 아니다", async () => {
  const { sdk, files, calls } = fakeBlob();
  files.set("reports/a.json", "x");
  const store = new VercelBlobStore({ token: "T", sdk });
  await store.remove("reports/a.json");
  assert.equal(files.has("reports/a.json"), false);
  assert.equal(calls[0].fn, "del");
  const notFound = Object.assign(new Error("없음"), { name: "BlobNotFoundError" });
  await new VercelBlobStore({ token: "T", sdk: { ...sdk, del: async () => { throw notFound; } } as BlobSdk }).remove("reports/none.json");
});
await check("안전하지 않은 경로는 Blob 에 요청하지 않고 거부한다", async () => {
  const { sdk, calls } = fakeBlob();
  const store = new VercelBlobStore({ token: "T", sdk });
  for (const bad of ["../x", "/etc/passwd", "a//b"]) {
    await assert.rejects(() => store.write(bad, "x"), StorageError);
    await assert.rejects(() => store.read(bad), StorageError);
    await assert.rejects(() => store.remove(bad), StorageError);
  }
  assert.equal(calls.length, 0);
});
await check("Blob 오류 문구에 접속 키가 섞여 있어도 가려서 알린다", async () => {
  const { sdk } = fakeBlob({ failWith: new Error("접속 실패 token=SECRET_TOKEN_VALUE 거부됨") });
  const store = new VercelBlobStore({ token: "SECRET_TOKEN_VALUE", sdk });
  await assert.rejects(
    () => store.write("a.json", "x"),
    (e: Error) => e instanceof StorageError && !e.message.includes("SECRET_TOKEN_VALUE") && e.message.includes("***"),
  );
});
await check("보고서 저장소가 Blob 위에서도 똑같이 동작한다 (저장·읽기·목록·지우기)", async () => {
  const { sdk } = fakeBlob();
  const repo = new ReportRepository(new VercelBlobStore({ token: "T", sdk }), () => new Date("2026-11-20T03:00:00Z"));
  for (const d of ["2026-10-01", "2026-11-19", "2026-11-20"]) await repo.saveReport(report(d));
  assert.deepEqual(await repo.listReportDates(), ["2026-11-20", "2026-11-19", "2026-10-01"]);
  const got = await repo.getReport("2026-11-19");
  assert.ok(got.status === "found" && got.value.date === "2026-11-19");
  assert.deepEqual(await repo.pruneReports(), ["2026-10-01"]);
  assert.equal(repo.storeKind, "Vercel Blob");
});

// ===================================================================
console.log("[보관함 고르기]");
await check("BLOB_READ_WRITE_TOKEN 이 있으면 Vercel Blob, 없으면 로컬 폴더", () => {
  assert.equal(createStore({ BLOB_READ_WRITE_TOKEN: "tok" }).kind, "Vercel Blob");
  assert.equal(createStore({}).kind, "로컬 폴더");
  assert.equal(createStore({ BLOB_READ_WRITE_TOKEN: "   " }).kind, "로컬 폴더", "공백뿐인 키는 없는 것으로 본다");
});
await check("로컬 폴더 기본 이름은 .local-storage, REPORT_DATA_DIR 로 바꿀 수 있다", async () => {
  assert.equal(DEFAULT_LOCAL_DIR, ".local-storage");
  const dir = await tmpDir();
  try {
    const store = createStore({ REPORT_DATA_DIR: "custom" }, dir);
    await store.write("reports/a.json", "x");
    await access(path.join(dir, "custom", "reports", "a.json"));
    const def = createStore({}, dir);
    await def.write("reports/b.json", "y");
    await access(path.join(dir, ".local-storage", "reports", "b.json"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
await check("Vercel 에서 실행 중인데 키가 없으면 로컬 폴더로 몰래 넘어가지 않고 오류를 낸다", () => {
  assert.throws(() => createStore({ VERCEL: "1" }), (e: Error) => e instanceof StorageError && e.message.includes("BLOB_READ_WRITE_TOKEN"));
  assert.equal(createStore({ VERCEL: "1", BLOB_READ_WRITE_TOKEN: "tok" }).kind, "Vercel Blob");
});
await check("저장소 파일들이 읽기만으로 읽힌다 (실제 파일 내용 확인)", () =>
  withStore(async (store, dir) => {
    const repo = new ReportRepository(store);
    await repo.saveReport(report());
    const raw = await readFile(path.join(dir, "reports", "2026-11-20.json"), "utf8");
    assert.ok(raw.startsWith('{"schemaVersion":1,'));
  }));

console.log(`\n통과 ${passed}건, 실패 ${failed}건`);
process.exit(failed === 0 ? 0 : 1);
