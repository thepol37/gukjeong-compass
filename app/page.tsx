// Design Ref: §5.1 ① 보도 현황 / §5.4 — 저장된 하루치 보고서를 읽어 기준일·상태·숫자 카드를 보여 준다.
// 아래에 과제별 묶음 목록·기사 카드(작업 10)를 보여 준다.
// 주소의 ?date=YYYY-MM-DD 기준일(없으면 오늘, 한국 시간), ?stance= 필터, ?sort= 정렬을 쓴다.

import { connection } from "next/server";
import { Suspense } from "react";
import { kstDate } from "@/lib/collect/collect";
import { isValidDate } from "@/lib/errors";
import { ReportRepository, type ReadResult } from "@/lib/storage/reports";
import { createStore } from "@/lib/storage/textStore";
import type { DailyReport, RunProgress } from "@/lib/types";
import ReportHeader from "./_components/ReportHeader";
import StatCards from "./_components/StatCards";
import TaskGroupList from "./_components/TaskGroupList";
import { isFilter, isSort } from "@/lib/view";

/** 보고서를 읽는다. 보관함 설정이 잘못됐거나 접속에 실패하면 error 로 알려 준다. (자세한 원인은 서버 기록에만 남긴다) */
async function load(date: string): Promise<ReadResult<DailyReport> | { status: "error" } | { status: "running"; progress: RunProgress }> {
  try {
    const repo = new ReportRepository(createStore());
    const report = await repo.getReport(date);
    if (report.status !== "missing") return report;
    // 보고서가 아직 없으면, 새벽 실행이 처리 중인지 진행 상태를 본다. (CHECK.md A-5 — 처리 중에 "보고서 없음"만 보이던 문제)
    const progress = await repo.getProgress(date);
    return progress.status === "found" ? { status: "running", progress: progress.value } : report;
  } catch (e) {
    console.error("[보도 현황] 보고서를 읽지 못함:", e instanceof Error ? e.message : e);
    return { status: "error" };
  }
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="status" className="border-t-2 border-foreground py-6">
      <p className="font-serif text-xl font-bold">{title}</p>
      <p className="mt-2 text-sm text-muted">{children}</p>
    </div>
  );
}

/**
 * AI 분석이 크게 실패한 날은 화면에 분명히 알린다. (2026-12-12~14 에 AI 모델 지원 종료로 모든 분석이 실패했는데
 * 화면에는 "관련 보도 0"만 보여 원인을 알 수 없었다)
 * 본문을 읽은 기사 중 분석 실패가 30% 이상이고 5건 이상이면 경고한다.
 */
function AnalysisHealth({ report }: { report: DailyReport }) {
  const tried = report.articles.filter((a) => a.basis !== "본문 확인 안 됨").length;
  const failed = report.articles.filter((a) => a.basis === "분석 실패").length;
  if (failed < 5 || failed / Math.max(1, tried) < 0.3) return null;
  return (
    <div role="alert" className="mt-4 border-l-[3px] border-accent bg-wash py-3 pr-3 pl-3 text-sm">
      <p className="font-bold text-accent">AI 분석이 대부분 실패했습니다</p>
      <p className="mt-1 text-muted">
        본문을 읽은 기사 {tried.toLocaleString("ko-KR")}건 중 {failed.toLocaleString("ko-KR")}건을 AI 가 분석하지 못해 숫자가 실제보다 적게 보입니다. 관리자가
        서버 기록(AI 키·모델·사용 한도)을 확인한 뒤 이 날짜를 다시 실행해야 합니다.
      </p>
    </div>
  );
}

/** 새벽 실행이 처리 중일 때: 어디까지 했는지 보여 준다. 시각은 한국 시간. */
function Running({ progress: p }: { progress: RunProgress }) {
  const kst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString().slice(11, 16);
  const total = p.candidates.length;
  const pct = total ? Math.round((p.nextIndex / total) * 100) : 0;
  return (
    <div role="status" className="border-t-2 border-foreground py-6 text-sm">
      <p className="text-xs font-bold text-accent">처리 중 · 시작 {kst(p.startedAt)}</p>
      <p className="mt-1 font-serif text-xl font-bold">새벽 자동 처리가 진행 중입니다</p>
      {p.stage === "수집" ? (
        <p className="mt-2 text-muted">123대 국정과제별로 기사를 모으고 있습니다.</p>
      ) : (
        <>
          <p className="mt-2 text-muted">
            기사 {total.toLocaleString("ko-KR")}건 중 {p.nextIndex.toLocaleString("ko-KR")}건 분석 ({pct}%) · 마지막 갱신 {kst(p.updatedAt)}
          </p>
          <div className="mt-3 h-1.5 w-full overflow-hidden bg-rule" aria-hidden="true">
            <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
          </div>
        </>
      )}
      <p className="mt-3 text-xs text-muted">끝나면 이 화면을 새로 고침하면 결과가 보입니다.</p>
    </div>
  );
}

async function ReportView({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const params = await searchParams;
  // 오늘 날짜(new Date)는 요청이 들어올 때 계산해야 한다. 미리 그리기(prerender) 중에 쓰면 Next 16 이 오류를 낸다.
  await connection();
  const raw = params.date;
  const filter = isFilter(params.stance) ? params.stance : "전체";
  const sort = isSort(params.sort) ? params.sort : "negative";
  const asked = typeof raw === "string" ? raw : undefined;
  const invalid = asked !== undefined && !isValidDate(asked);
  const date = asked && !invalid ? asked : kstDate(new Date().toISOString());

  if (invalid) {
    return (
      <>
        <ReportHeader date={date} />
        <Notice title="날짜 형식이 올바르지 않습니다.">기준일을 다시 골라 주세요. 오늘 날짜({date})로 열어 두었습니다.</Notice>
      </>
    );
  }

  const result = await load(date);
  if (result.status === "found") {
    const report = result.value;
    return (
      <>
        <ReportHeader date={date} report={report} />
        <StatCards counts={report.counts} />
        <AnalysisHealth report={report} />
        {report.failures.length > 0 && (
          <p className="mt-3 text-xs text-accent">
            일부 국정과제({report.failures.length}개)는 검색에 실패해 이 보고서에 빠졌을 수 있습니다.
          </p>
        )}
        {report.articles.length === 0 ? (
          <Notice title="이 날짜에 수집된 기사가 없습니다.">검색된 기사가 없거나 모두 기준일이 달랐습니다.</Notice>
        ) : (
          <TaskGroupList date={date} articles={report.articles} filter={filter} sort={sort} />
        )}
      </>
    );
  }

  return (
    <>
      <ReportHeader date={date} />
      {result.status === "running" && <Running progress={result.progress} />}
      {result.status === "missing" && <Notice title="아직 이 날짜의 보고서가 없습니다.">새벽 자동 실행 전이거나 실행에 실패했을 수 있습니다. 다른 날짜를 골라 보세요.</Notice>}
      {result.status === "corrupted" && <Notice title="이 날짜의 보고서 파일이 손상되어 읽을 수 없습니다.">관리자에게 알려 주세요. 다시 실행하면 새로 만들어집니다.</Notice>}
      {result.status === "error" && <Notice title="보고서를 불러오지 못했습니다.">저장소 설정이나 연결에 문제가 있을 수 있습니다. 잠시 뒤 다시 시도해 주세요.</Notice>}
    </>
  );
}

export default function Home(props: PageProps<"/">) {
  return (
    <section>
      <Suspense fallback={<p className="text-sm text-muted">불러오는 중…</p>}>
        <ReportView searchParams={props.searchParams} />
      </Suspense>
    </section>
  );
}
