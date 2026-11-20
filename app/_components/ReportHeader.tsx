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

function Status({ report }: { report: DailyReport }) {
  if (!report.completedAt) {
    return <span className="text-amber-700 dark:text-amber-400">● 진행 중 (시작 {kstTime(report.startedAt)})</span>;
  }
  const early = isBeforeEight(report.date, report.completedAt);
  const label = report.status === "일부 실패" ? "일부 실패로 완료" : "완료";
  return (
    <span>
      <span className={report.status === "일부 실패" ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}>● {label}</span>{" "}
      {kstTime(report.completedAt)} ({early ? "8시 전 완료" : "8시 이후 완료"})
    </span>
  );
}

export default function ReportHeader({ date, report }: { date: string; report?: DailyReport }) {
  const linkClass = "rounded border border-foreground/20 px-2 py-1 text-sm hover:bg-foreground/5";
  return (
    <section aria-label="기준일" className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <form action="/" className="flex items-center gap-2">
        <label htmlFor="date" className="text-sm font-medium">
          기준일
        </label>
        <Link href={`/?date=${shiftDate(date, -1)}`} className={linkClass} aria-label="전날">
          ◀
        </Link>
        <input id="date" name="date" type="date" defaultValue={date} required className="rounded border border-foreground/20 bg-background px-2 py-1 text-sm" />
        <Link href={`/?date=${shiftDate(date, 1)}`} className={linkClass} aria-label="다음날">
          ▶
        </Link>
        <button type="submit" className="rounded bg-foreground px-3 py-1 text-sm text-background">
          보기
        </button>
      </form>
      {report && <p className="text-sm">{<Status report={report} />}</p>}
    </section>
  );
}
