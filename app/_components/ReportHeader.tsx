// Design Ref: §5.3 ReportHeader — 기준일 선택과 실행 상태(완료 시각, 8시 전 완료 여부).
// 날짜 선택은 일반 입력 칸 + 보내기 버튼(주소의 ?date= 로 이동)이라 브라우저 코드가 필요 없다.

import Link from "next/link";
import type { DailyReport } from "@/lib/types";

/** YYYY-MM-DD 에서 days 일 뒤 날짜 */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ISO 시각을 한국 시간 "HH:mm" 으로 */
function kstTime(iso: string): string {
  return new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString().slice(11, 16);
}

/** 완료 시각이 기준일 오전 8시(한국 시간) 이전인지 */
export function isBeforeEight(date: string, completedAt: string): boolean {
  return new Date(completedAt).getTime() <= new Date(`${date}T08:00:00+09:00`).getTime();
}

/** YYYY-MM-DD → "2026년 11월 20일 금요일" */
export function longDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const day = ["일", "월", "화", "수", "목", "금", "토"][d.getUTCDay()];
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${day}요일`;
}

function Status({ report }: { report: DailyReport }) {
  if (!report.completedAt) {
    return <span className="font-bold text-accent">처리 중 · 시작 {kstTime(report.startedAt)}</span>;
  }
  const early = isBeforeEight(report.date, report.completedAt);
  const partial = report.status === "일부 실패";
  return (
    <span>
      <span className={`font-bold ${partial ? "text-accent" : "text-foreground"}`}>{partial ? "일부 실패로 완료" : "완료"}</span>{" "}
      <span className="text-muted">
        {kstTime(report.completedAt)} · {early ? "8시 전 완료" : "8시 이후 완료"}
      </span>
    </span>
  );
}

export default function ReportHeader({ date, report }: { date: string; report?: DailyReport }) {
  const arrow = "px-2 py-1 text-muted hover:text-accent";
  return (
    <section aria-label="기준일" className="mb-6">
      <p className="text-xs font-bold text-accent">보도 현황</p>
      <h1 className="mt-1 font-serif text-3xl leading-tight font-black sm:text-4xl">{longDate(date)}</h1>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm">
        <form action="/" className="flex items-center gap-1">
          <label htmlFor="date" className="mr-1 text-xs font-bold text-muted">
            기준일
          </label>
          <Link href={`/?date=${shiftDate(date, -1)}`} className={arrow} aria-label="전날">
            ←
          </Link>
          <input id="date" name="date" type="date" defaultValue={date} required className="border-b border-foreground bg-transparent px-1 py-0.5 text-sm" />
          <Link href={`/?date=${shiftDate(date, 1)}`} className={arrow} aria-label="다음날">
            →
          </Link>
          <button type="submit" className="ml-2 bg-foreground px-3 py-1 text-xs font-bold text-background hover:bg-accent">
            보기
          </button>
        </form>
        {report && <p className="text-xs">{<Status report={report} />}</p>}
      </div>
    </section>
  );
}
