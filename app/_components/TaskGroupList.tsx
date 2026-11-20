// Design Ref: §5.3 TaskGroupList — 필터·정렬 바와 과제별 묶음 목록(접기/펼치기).
// 필터·정렬은 주소(?stance=&sort=)로 바뀌는 링크라 브라우저 코드가 필요 없고, 접기/펼치기는 <details> 로 한다.

import Link from "next/link";
import { buildView, FILTERS, SORT_LABELS, SORTS, type Filter, type Sort } from "@/lib/view";
import type { Article } from "@/lib/types";
import ArticleCard from "./ArticleCard";

function href(date: string, filter: Filter, sort: Sort) {
  const q = new URLSearchParams({ date });
  if (filter !== "전체") q.set("stance", filter);
  if (sort !== "negative") q.set("sort", sort);
  return `/?${q.toString()}`;
}

const chip = (active: boolean) =>
  `rounded-full border px-3 py-1 text-sm ${active ? "border-foreground bg-foreground text-background" : "border-foreground/25 hover:bg-foreground/5"}`;

function Flat({ title, note, articles }: { title: string; note: string; articles: Article[] }) {
  if (articles.length === 0) return null;
  return (
    <section className="mt-4">
      <h3 className="font-semibold">
        {title} <span className="text-sm font-normal text-foreground/60">{articles.length}건</span>
      </h3>
      <p className="mt-0.5 text-xs text-foreground/60">{note}</p>
      <div className="mt-2 space-y-3">
        {articles.map((a) => (
          <ArticleCard key={a.id} article={a} />
        ))}
      </div>
    </section>
  );
}

export default function TaskGroupList({ date, articles, filter, sort }: { date: string; articles: Article[]; filter: Filter; sort: Sort }) {
  const view = buildView(articles, filter, sort);
  const empty = view.groups.length + view.unrelated.length + view.unverified.length === 0;
  return (
    <section aria-label="과제별 보도 목록" className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="판정 필터" className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <Link key={f} href={href(date, f, sort)} className={chip(f === filter)} aria-current={f === filter ? "true" : undefined}>
              {f}
            </Link>
          ))}
        </nav>
        <nav aria-label="정렬" className="flex items-center gap-2 text-sm">
          <span className="text-foreground/60">정렬</span>
          {SORTS.map((s) => (
            <Link key={s} href={href(date, filter, s)} className={s === sort ? "font-bold underline underline-offset-4" : "text-foreground/70 hover:underline"} aria-current={s === sort ? "true" : undefined}>
              {SORT_LABELS[s]}
            </Link>
          ))}
        </nav>
      </div>

      {empty && <p className="mt-6 rounded-lg border border-dashed border-foreground/25 p-6 text-sm text-foreground/70">이 조건에 맞는 기사가 없습니다.</p>}

      <div className="mt-4 space-y-3">
        {view.groups.map((g) => (
          <details key={g.taskNo} open={g.negativeCount > 0} className="rounded-lg border border-foreground/20">
            <summary className="cursor-pointer select-none p-3 font-medium">
              국정{g.taskNo} {g.title}{" "}
              <span className="ml-1 text-sm font-normal text-foreground/70">
                {g.articles.length}건{g.negativeCount > 0 && <span className="font-bold text-red-700 dark:text-red-400"> (부정 {g.negativeCount})</span>}
              </span>
            </summary>
            <div className="space-y-3 border-t border-foreground/10 p-3">
              {g.articles.map((a) => (
                <ArticleCard key={a.id} article={a} />
              ))}
            </div>
          </details>
        ))}
      </div>

      <Flat title="관련 없음 기사" note="국정과제와 연결할 근거가 기사 본문에서 확인되지 않은 기사입니다." articles={view.unrelated} />
      <Flat title="확인 안 된 기사" note="본문을 읽지 못했거나 AI 분석이 실패해 국정과제 연결을 확인하지 못한 기사입니다. 위 숫자에 넣지 않았습니다." articles={view.unverified} />
    </section>
  );
}
