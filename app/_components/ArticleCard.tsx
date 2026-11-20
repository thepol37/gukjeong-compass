// Design Ref: §5.3 ArticleCard — 기사 한 건: 판정(색 있는 작은 소제목), 제목(원문 링크), 언론사·시각, 국정과제 번호, 요약, 판단 이유, 대응 방향(제안).
// 규칙 검사가 남긴 메모(warnings — 예: "요약에 본문에서 못 찾은 단어")는 프로그램 내부 점검용이라 화면에 보이지 않는다.
// (저장 데이터에는 남고, 정확도 검토표의 "자동 검사 메모" 칸에서 볼 수 있다)

import type { Article } from "@/lib/types";

const TONE: Record<string, string> = {
  긍정: "text-positive",
  부정: "text-negative",
  중립: "text-neutral",
  "관련 없음": "text-muted",
};

/** ISO 시각을 한국 시간 "MM.DD HH:mm" 으로 */
function kst(iso: string): string {
  const s = new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString();
  return `${s.slice(5, 7)}.${s.slice(8, 10)} ${s.slice(11, 16)}`;
}

export default function ArticleCard({ article: a }: { article: Article }) {
  return (
    <article className="border-t border-rule py-4 first:border-t-0">
      <p className={`text-xs font-bold ${TONE[a.stance]}`}>
        {a.stance}
        <span className="font-normal text-muted">
          {" "}
          · {a.source} · {kst(a.publishedAt)}
          {a.taskNos.length > 0 && <> · {a.taskNos.map((n) => `국정${n}`).join(", ")}</>}
        </span>
      </p>
      <h4 className="mt-1 font-serif text-lg leading-snug font-bold">
        <a href={a.url} target="_blank" rel="noopener noreferrer" className="decoration-accent decoration-2 underline-offset-4 hover:underline">
          {a.title}
          <span className="sr-only"> (새 창에서 원문 열기)</span>
        </a>
      </h4>
      {a.summary && <p className="mt-2 text-[15px] leading-relaxed">{a.summary}</p>}
      {a.reason && (
        <p className="mt-2 text-sm leading-relaxed text-muted">
          <span className="font-bold text-foreground">판단 이유</span> {a.reason}
        </p>
      )}
      {a.response && (
        <div className="mt-3 border-l-[3px] border-accent bg-wash py-2 pr-3 pl-3 text-sm leading-relaxed">
          <p className="text-xs font-bold text-accent">대응 방향 (제안)</p>
          <p className="mt-0.5">{a.response.replace(/^제안:\s*/, "")}</p>
        </div>
      )}
    </article>
  );
}
