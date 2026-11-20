// Design Ref: §5.3 StatCards — 숫자 카드 4개(관련 보도·긍정·부정·판단 보류)와 "확인 안 된 기사" 안내.
// 숫자는 보고서에 저장된 값(counts)을 그대로 보여 준다. (lib/report.ts 가 기사에서 직접 센 값)

import type { DailyReport } from "@/lib/types";

const CARDS = [
  { key: "related", label: "관련 보도", tone: "border-foreground/30" },
  { key: "positive", label: "긍정", tone: "border-emerald-500/60" },
  { key: "negative", label: "부정", tone: "border-red-500/60" },
  { key: "hold", label: "판단 보류", tone: "border-amber-500/60" },
] as const;

export default function StatCards({ counts }: { counts: DailyReport["counts"] }) {
  return (
    <section aria-label="보도 숫자">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {CARDS.map((c) => (
          <li key={c.key} className={`rounded-lg border-2 p-4 ${c.tone}`}>
            <p className="text-sm text-foreground/70">{c.label}</p>
            <p className="mt-1 text-3xl font-bold tabular-nums">{counts[c.key].toLocaleString("ko-KR")}</p>
          </li>
        ))}
      </ul>
      {counts.unverified > 0 && (
        <p className="mt-2 text-sm text-foreground/70">
          본문을 읽지 못했거나 AI 분석이 실패해 국정과제 연결을 확인하지 못한 기사 {counts.unverified.toLocaleString("ko-KR")}건은 위 숫자에 넣지 않았습니다.
        </p>
      )}
    </section>
  );
}
