// Design Ref: §5.3 StatCards — 숫자 4개(관련 보도·긍정·부정·중립). 관련 보도 = 긍정 + 부정 + 중립.
// 상자 대신 굵은 검은 윗줄 아래 세로 구분선으로 나눈 숫자 줄로 보여 준다. (신문 지표 표처럼)

import type { DailyReport } from "@/lib/types";

const CARDS = [
  { key: "related", label: "관련 보도", tone: "text-foreground" },
  { key: "positive", label: "긍정", tone: "text-positive" },
  { key: "negative", label: "부정", tone: "text-negative" },
  { key: "hold", label: "중립", tone: "text-neutral" },
] as const;

export default function StatCards({ counts }: { counts: DailyReport["counts"] }) {
  const total = counts.related || 1;
  return (
    <section aria-label="보도 숫자" className="border-t-2 border-foreground">
      <ul className="grid grid-cols-2 sm:grid-cols-4">
        {CARDS.map((c, i) => (
          // 왼쪽 세로 구분선: 휴대폰(2칸)에서는 각 줄의 둘째 칸에만, 넓은 화면(4칸)에서는 첫 칸을 뺀 모든 칸에
          <li key={c.key} className={`border-rule py-4 pr-4 ${i === 0 ? "" : i === 2 ? "sm:border-l sm:pl-4" : "border-l pl-4"}`}>
            <p className={`text-xs font-bold ${c.tone}`}>{c.label}</p>
            <p className="mt-1 font-serif text-4xl font-black tabular-nums">{counts[c.key].toLocaleString("ko-KR")}</p>
            {c.key !== "related" && <p className="mt-0.5 text-xs text-muted">{Math.round((counts[c.key] / total) * 100)}%</p>}
            {c.key === "related" && <p className="mt-0.5 text-xs text-muted">국정과제와 연결된 기사</p>}
          </li>
        ))}
      </ul>
      {/* 긍정·부정·중립 비율 막대 */}
      <div className="flex h-1.5 w-full overflow-hidden bg-rule" aria-hidden="true">
        <div className="bg-positive" style={{ width: `${(counts.positive / total) * 100}%` }} />
        <div className="bg-negative" style={{ width: `${(counts.negative / total) * 100}%` }} />
        <div className="bg-neutral" style={{ width: `${(counts.hold / total) * 100}%` }} />
      </div>
    </section>
  );
}
