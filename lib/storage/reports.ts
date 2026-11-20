// Design Ref: §3.3 저장 위치 / §4.2 GET /api/report — 하루치 보고서와 진행 상태를 날짜별로 저장하고 불러온다.
//   reports/YYYY-MM-DD.json   그날의 DailyReport
//   progress/YYYY-MM-DD.json  새벽 실행의 진행 상태 (끝나면 지운다)
//
// 지키는 약속
//   - 저장 전에 모양을 검사한다. 깨진 데이터는 저장하지 않는다.
//   - 읽을 때도 검사한다. 파일이 깨졌으면 "손상됨"으로 알려 주고 화면이 죽지 않게 한다.
//   - 기사 본문은 이 파일 어디에도 없다. (Article 에 본문 칸이 없다 — PRD 7번)
//   - 오래된 보고서는 지울 수 있다. 검색 서비스(네이버)에서 온 제목을 오래 들고 있지 않도록
//     보관 기간(기본 21일)을 정해 두었다. (DESIGN.md §7 네이버 데이터 취급 원칙)

import { isValidDate } from "../errors";
import type { DailyReport, RunProgress } from "../types";
import { StorageError, type TextStore } from "./textStore";
import { parseProgress, parseReport, SCHEMA_VERSION, type Parsed } from "./validate";

/**
 * 보고서를 보관하는 기본 기간(일). 이보다 오래된 보고서는 pruneReports 로 지운다.
 * 네이버 약관이 서버 보관을 최대 21일로 제한한다는 보도가 있어 그에 맞췄다. (공식 원문 확인 후 조정)
 */
export const REPORT_RETENTION_DAYS = 21;

/** 읽기 결과: 있음 / 없음 / 손상됨 */
export type ReadResult<T> =
  | { status: "found"; value: T }
  | { status: "missing" }
  | { status: "corrupted"; reason: string };

const reportPath = (date: string) => `reports/${assertDate(date)}.json`;
const progressPath = (date: string) => `progress/${assertDate(date)}.json`;

function assertDate(date: string): string {
  if (typeof date !== "string" || !isValidDate(date)) throw new StorageError(`날짜 형식이 올바르지 않습니다: ${String(date).slice(0, 20)}`);
  return date;
}

/** 시각을 한국 시간 기준 YYYY-MM-DD 로 바꾼다. */
function kstDay(d: Date): string {
  return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** YYYY-MM-DD 에서 days 일 전 날짜 */
function daysBefore(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export class ReportRepository {
  constructor(
    private readonly store: TextStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** 어느 보관함을 쓰는지 (기록용) */
  get storeKind() {
    return this.store.kind;
  }

  private async load<T>(path: string, parse: (raw: unknown) => Parsed<T>): Promise<ReadResult<T>> {
    const text = await this.store.read(path);
    if (text === null) return { status: "missing" };
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { status: "corrupted", reason: "JSON 이 아님" };
    }
    const parsed = parse(raw);
    return parsed.ok ? { status: "found", value: parsed.value } : { status: "corrupted", reason: parsed.reason };
  }

  /** 보고서를 읽는다. */
  async getReport(date: string): Promise<ReadResult<DailyReport>> {
    return this.load(reportPath(date), parseReport);
  }

  /** 보고서를 저장한다. 같은 날짜가 있으면 덮어쓴다. 모양이 틀리면 저장하지 않고 StorageError. */
  async saveReport(report: DailyReport): Promise<void> {
    const doc = { schemaVersion: SCHEMA_VERSION, ...report };
    const parsed = parseReport(JSON.parse(JSON.stringify(doc)));
    if (!parsed.ok) throw new StorageError(`보고서 모양이 올바르지 않아 저장하지 않았습니다: ${parsed.reason}`);
    await this.store.write(reportPath(report.date), JSON.stringify(doc));
  }

  async deleteReport(date: string): Promise<void> {
    await this.store.remove(reportPath(date));
  }

  /** 저장된 보고서 날짜 목록 (최근 날짜가 앞) */
  async listReportDates(): Promise<string[]> {
    return this.datesUnder("reports/");
  }

  async getProgress(date: string): Promise<ReadResult<RunProgress>> {
    return this.load(progressPath(date), parseProgress);
  }

  async saveProgress(progress: RunProgress): Promise<void> {
    const doc = { schemaVersion: SCHEMA_VERSION, ...progress };
    const parsed = parseProgress(JSON.parse(JSON.stringify(doc)));
    if (!parsed.ok) throw new StorageError(`진행 상태 모양이 올바르지 않아 저장하지 않았습니다: ${parsed.reason}`);
    await this.store.write(progressPath(progress.date), JSON.stringify(doc));
  }

  async deleteProgress(date: string): Promise<void> {
    await this.store.remove(progressPath(date));
  }

  /**
   * 보관 기간이 지난 보고서·진행 상태를 지운다. 지운 날짜 목록을 돌려준다.
   * 오늘 날짜는 절대 지우지 않고, keepDays 는 1 이상이어야 한다. (실수로 전부 지우지 못하게)
   */
  async pruneReports(keepDays: number = REPORT_RETENTION_DAYS): Promise<string[]> {
    if (!Number.isInteger(keepDays) || keepDays < 1) throw new StorageError("보관 기간(keepDays)은 1 이상의 정수여야 합니다.");
    const cutoff = daysBefore(kstDay(this.now()), keepDays);
    const deleted = new Set<string>();
    for (const [prefix, remove] of [
      ["reports/", (d: string) => this.deleteReport(d)],
      ["progress/", (d: string) => this.deleteProgress(d)],
    ] as const) {
      for (const date of await this.datesUnder(prefix)) {
        if (date < cutoff) {
          await remove(date);
          deleted.add(date);
        }
      }
    }
    return Array.from(deleted).sort();
  }

  /** prefix 아래의 "날짜.json" 파일에서 날짜만 모은다. (이름이 날짜 모양이 아닌 파일은 무시) */
  private async datesUnder(prefix: "reports/" | "progress/"): Promise<string[]> {
    const paths = await this.store.list(prefix);
    const dates = paths
      .map((p) => p.match(new RegExp(`^${prefix}(\\d{4}-\\d{2}-\\d{2})\\.json$`))?.[1])
      .filter((d): d is string => !!d && isValidDate(d));
    return Array.from(new Set(dates)).sort().reverse();
  }
}
