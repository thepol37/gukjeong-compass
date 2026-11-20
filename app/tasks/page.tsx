// Design Ref: §5.1 ② 123대 국정과제 / §5.4 — 검색창(번호·제목·부처), 국정목표 선택(5개), 과제 목록, 펼치면 과제목표·주요내용·기대효과.
// 검색어(?q=)와 국정목표(?goal=)는 주소로 바뀌고, 펼치기는 <details> 라 브라우저 코드가 필요 없다.

import Link from "next/link";
import { Suspense } from "react";
import { filterTasks, GOALS, parseGoal } from "@/lib/taskSearch";
import { tasks } from "@/lib/tasks";

export const metadata = { title: "123대 국정과제 · 국정나침반" };

/** 국정목표 탭: 고른 것은 빨간 밑줄 */
const tab = (active: boolean) => `border-b-2 pb-0.5 ${active ? "border-accent" : "border-transparent text-muted hover:text-foreground"}`;

function Section({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <h4 className="text-xs font-bold text-accent">{label}</h4>
      <p className="mt-1 text-sm leading-relaxed whitespace-pre-line">{text}</p>
    </div>
  );
}

async function TaskBrowser({ searchParams }: { searchParams: PageProps<"/tasks">["searchParams"] }) {
  const params = await searchParams;
  const q = (typeof params.q === "string" ? params.q : "").slice(0, 50);
  const goalNo = parseGoal(params.goal);
  const list = filterTasks(tasks, q, goalNo);
  const link = (goal?: number) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (goal) p.set("goal", String(goal));
    return `/tasks${p.size ? `?${p}` : ""}`;
  };

  return (
    <>
      <form action="/tasks" role="search" className="flex flex-wrap items-center gap-3 border-t-2 border-foreground pt-4">
        <label htmlFor="q" className="sr-only">
          국정과제 검색
        </label>
        <input id="q" name="q" defaultValue={q} placeholder="번호·제목·부처로 검색 (예: 검찰, 3, 국조실)" className="min-w-0 flex-1 border-b border-foreground bg-transparent px-1 py-2 text-base placeholder:text-muted focus:border-accent focus:outline-none" />
        {goalNo && <input type="hidden" name="goal" value={goalNo} />}
        <button type="submit" className="bg-foreground px-4 py-2 text-xs font-bold text-background hover:bg-accent">
          검색
        </button>
        {(q || goalNo) && (
          <Link href="/tasks" className="text-xs text-muted underline underline-offset-4 hover:text-accent">
            초기화
          </Link>
        )}
      </form>

      <nav aria-label="국정목표" className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm font-bold">
        <Link href={link()} className={tab(!goalNo)} aria-current={!goalNo ? "true" : undefined}>
          전체
        </Link>
        {GOALS.map((g) => (
          <Link key={g.no} href={link(g.no)} className={tab(goalNo === g.no)} aria-current={goalNo === g.no ? "true" : undefined}>
            {g.no}. {g.name}
          </Link>
        ))}
      </nav>

      <p className="mt-6 border-b border-rule pb-2 text-xs text-muted" role="status">
        {list.length === tasks.length ? `전체 ${tasks.length}개 과제` : `${tasks.length}개 중 ${list.length}개 과제`}
      </p>

      {list.length === 0 ? (
        <p className="py-8 text-sm text-muted">검색 결과가 없습니다. 검색어를 줄이거나 국정목표를 바꿔 보세요.</p>
      ) : (
        <ul>
          {list.map((t) => (
            <li key={t.no}>
              <details className="border-b border-rule">
                <summary className="flex cursor-pointer items-start gap-3 py-4 select-none">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-accent">
                      국정{t.no} <span className="font-normal text-muted">· {t.dept}</span>
                    </p>
                    <h3 className="font-serif text-lg leading-snug font-bold">{t.title}</h3>
                  </div>
                  <span className="toggle w-5 shrink-0 pt-3 text-center text-lg text-muted" aria-hidden="true" />
                </summary>
                <div className="space-y-4 pb-6 sm:pl-6">
                  <p className="text-xs text-muted">
                    {t.goal} › {t.strategy}
                  </p>
                  <Section label="과제목표" text={t.objectives} />
                  <Section label="주요내용" text={t.contents} />
                  <Section label="기대효과" text={t.effects} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function TasksPage(props: PageProps<"/tasks">) {
  return (
    <section>
      <p className="text-xs font-bold text-accent">국정과제</p>
      <h1 className="mt-1 font-serif text-3xl leading-tight font-black sm:text-4xl">이재명정부 123대 국정과제</h1>
      <p className="mt-2 mb-6 text-sm text-muted">국정과제 공개본 기준입니다. 과제를 누르면 과제목표·주요내용·기대효과를 볼 수 있습니다.</p>
      <Suspense fallback={<p className="text-sm text-muted">불러오는 중…</p>}>
        <TaskBrowser searchParams={props.searchParams} />
      </Suspense>
    </section>
  );
}
