// Design Ref: §5.1 ② 123대 국정과제 / §5.4 — 검색창(번호·제목·부처), 국정목표 선택(5개), 과제 목록, 펼치면 과제목표·주요내용·기대효과.
// 검색어(?q=)와 국정목표(?goal=)는 주소로 바뀌고, 펼치기는 <details> 라 브라우저 코드가 필요 없다.

import Link from "next/link";
import { Suspense } from "react";
import { filterTasks, GOALS, parseGoal } from "@/lib/taskSearch";
import { tasks } from "@/lib/tasks";

export const metadata = { title: "123대 국정과제 · 국정나침반" };

const chip = (active: boolean) =>
  `rounded-full border px-3 py-1 text-sm ${active ? "border-foreground bg-foreground text-background" : "border-foreground/25 hover:bg-foreground/5"}`;

function Section({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <h4 className="text-sm font-semibold">{label}</h4>
      <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-foreground/85">{text}</p>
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
      <form action="/tasks" role="search" className="flex flex-wrap items-center gap-2">
        <label htmlFor="q" className="sr-only">
          국정과제 검색
        </label>
        <input id="q" name="q" defaultValue={q} placeholder="번호·제목·부처로 검색 (예: 검찰, 3, 국조실)" className="min-w-0 flex-1 rounded border border-foreground/20 bg-background px-3 py-2 text-sm" />
        {goalNo && <input type="hidden" name="goal" value={goalNo} />}
        <button type="submit" className="rounded bg-foreground px-4 py-2 text-sm text-background">
          검색
        </button>
        {(q || goalNo) && (
          <Link href="/tasks" className="text-sm text-foreground/70 underline underline-offset-4">
            초기화
          </Link>
        )}
      </form>

      <nav aria-label="국정목표" className="mt-3 flex flex-wrap gap-2">
        <Link href={link()} className={chip(!goalNo)} aria-current={!goalNo ? "true" : undefined}>
          전체
        </Link>
        {GOALS.map((g) => (
          <Link key={g.no} href={link(g.no)} className={chip(goalNo === g.no)} aria-current={goalNo === g.no ? "true" : undefined}>
            {g.no}. {g.name}
          </Link>
        ))}
      </nav>

      <p className="mt-4 text-sm text-foreground/70" role="status">
        {list.length === tasks.length ? `전체 ${tasks.length}개 과제` : `${tasks.length}개 중 ${list.length}개 과제`}
      </p>

      {list.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-foreground/25 p-6 text-sm text-foreground/70">검색 결과가 없습니다. 검색어를 줄이거나 국정목표를 바꿔 보세요.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {list.map((t) => (
            <li key={t.no}>
              <details className="rounded-lg border border-foreground/20">
                <summary className="cursor-pointer select-none p-3">
                  <span className="font-semibold tabular-nums">국정{t.no}</span> <span className="font-medium">{t.title}</span>
                  <span className="ml-2 text-sm text-foreground/60">
                    {t.dept} · {t.goalNo}. {t.goal}
                  </span>
                </summary>
                <div className="space-y-4 border-t border-foreground/10 p-4">
                  <p className="text-xs text-foreground/60">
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
      <h1 className="text-xl font-bold">이재명정부 123대 국정과제</h1>
      <p className="mt-1 mb-5 text-sm text-foreground/70">국정과제 공개본 기준입니다. 번호를 누르면 과제목표·주요내용·기대효과를 볼 수 있습니다.</p>
      <Suspense fallback={<p className="text-sm text-foreground/70">불러오는 중…</p>}>
        <TaskBrowser searchParams={props.searchParams} />
      </Suspense>
    </section>
  );
}
