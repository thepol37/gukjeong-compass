// Design Ref: §5.3 TaskGroupList — 필터·정렬 바와 과제별 묶음 목록(접기/펼치기).
// 필터·정렬은 주소(?stance=&sort=)로 바뀌는 링크라 브라우저 코드가 필요 없고, 접기/펼치기는 <details> 로 한다.
// 모양: 필터는 빨간 밑줄 탭, 묶음마다 빨간 "국정N" 소제목 + 명조 과제 제목, 가는 구분선으로 나눈다.

import Link from "next/link";
import type { Article } from "@/lib/types";
import { buildView, FILTERS, SORT_LABELS, SORTS, type Filter, type Sort } from "@/lib/view";
import ArticleCard from "./ArticleCard";

function href(date: string, filter: Filter, sort: Sort) {
  const q = new URLSearchParams({ date });
  if (filter !== "전체") q.set("stance", filter);
  if (sort !== "negative") q.set("sort", sort);
  return `/?${q.toString()}`;
}

export default function TaskGroupList({ date, articles, filter, sort }: { date: string; articles: Article[]; filter: Filter; sort: Sort }) {
  const groups = buildView(articles, filter, sort);
  return (
    <section aria-label="과제별 보도 목록" className="mt-10">
      <div className="flex items-baseline justify-between border-b-2 border-foreground pb-2">
        <h2 className="font-serif text-xl font-bold">국정과제별 보도</h2>
        <p className="text-xs text-muted">{groups.length}개 과제</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule py-2">
        <nav aria-label="판정 필터" className="flex flex-wrap gap-4 text-sm font-bold">
          {FILTERS.map((f) => (
            <Link
              key={f}
              href={href(date, f, sort)}
              aria-current={f === filter ? "true" : undefined}
              className={`border-b-2 pb-0.5 ${f === filter ? "border-accent" : "border-transparent text-muted hover:text-foreground"}`}
            >
              {f}
            </Link>
          ))}
        </nav>
        <nav aria-label="정렬" className="flex items-center gap-3 text-xs">
          <span className="text-muted">정렬</span>
          {SORTS.map((s) => (
            <Link key={s} href={href(date, filter, s)} aria-current={s === sort ? "true" : undefined} className={s === sort ? "font-bold" : "text-muted hover:text-foreground"}>
              {SORT_LABELS[s]}
            </Link>
          ))}
        </nav>
      </div>

      {groups.length === 0 && <p className="py-8 text-sm text-muted">이 조건에 맞는 기사가 없습니다.</p>}

      <div>
        {groups.map((g) => (
          <details key={g.taskNo} open={g.negativeCount > 0} className="border-b border-rule">
            <summary className="flex cursor-pointer items-start gap-3 py-4 select-none">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-accent">국정{g.taskNo}</p>
                <h3 className="font-serif text-lg leading-snug font-bold">{g.title}</h3>
              </div>
              <p className="shrink-0 pt-4 text-right text-xs text-muted">
                {g.articles.length}건{g.negativeCount > 0 && <span className="font-bold text-negative"> · 부정 {g.negativeCount}</span>}
              </p>
              <span className="toggle w-5 shrink-0 pt-3 text-center text-lg text-muted" aria-hidden="true" />
            </summary>
            <div className="pb-2 pl-0 sm:pl-6">
              {g.articles.map((a) => (
                <ArticleCard key={a.id} article={a} />
              ))}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
