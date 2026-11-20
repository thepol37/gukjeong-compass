// Design Ref: §5.3 ArticleCard — 기사 한 건: 판정 배지, 제목(원문 링크), 언론사·시각, 국정과제 번호, 요약, 판단 이유, 대응 방향(제안), 경고.

import type { Article } from "@/lib/types";

const BADGE: Record<string, string> = {
  긍정: "bg-emerald-600 text-white",
  부정: "bg-red-600 text-white",
  "판단 보류": "bg-amber-500 text-black",
  "관련 없음": "bg-foreground/20 text-foreground",
};

/** ISO 시각을 한국 시간 "MM-DD HH:mm" 으로 */
function kst(iso: string): string {
  return new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString().slice(5, 16).replace("T", " ");
}

export default function ArticleCard({ article: a }: { article: Article }) {
  const unverified = a.basis !== "본문";
  const badge = unverified ? `판단 보류 · ${a.basis}` : a.stance;
  return (
    <article className="rounded-lg border border-foreground/15 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-xs font-bold ${BADGE[unverified ? "판단 보류" : a.stance]}`}>{badge}</span>
        <a href={a.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline-offset-2 hover:underline">
          {a.title}
          <span className="sr-only"> (새 창에서 원문 열기)</span>
        </a>
      </div>
      <p className="mt-1 text-xs text-foreground/60">
        {a.source} · {kst(a.publishedAt)}
        {a.taskNos.length > 0 && <> · {unverified ? "후보 " : ""}{a.taskNos.map((n) => `국정${n}`).join(", ")}</>}
      </p>
      {a.summary && <p className="mt-2 text-sm">{a.summary}</p>}
      {a.reason && (
        <p className="mt-1 text-sm text-foreground/80">
          <span className="font-medium">판단 이유</span> {a.reason}
        </p>
      )}
      {a.response && (
        <div className="mt-2 rounded border border-red-500/40 bg-red-500/5 p-2 text-sm">
          <p className="text-xs font-bold text-red-700 dark:text-red-400">대응 방향 (제안)</p>
          <p className="mt-0.5">{a.response.replace(/^제안:\s*/, "")}</p>
        </div>
      )}
      {a.warnings.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-amber-700 dark:text-amber-400">
          {a.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </article>
  );
}
