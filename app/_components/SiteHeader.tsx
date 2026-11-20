"use client";

// Design Ref: §5.1 — 모든 화면 맨 위의 제호(마스트헤드)와 메뉴. 지금 보고 있는 메뉴는 빨간 밑줄로 표시한다.
// 맨 위의 가는 빨간 띠와 명조 제호는 신문 1면 느낌을 내기 위한 것이다.

import Link from "next/link";
import { usePathname } from "next/navigation";

const MENUS = [
  { href: "/", label: "보도 현황" },
  { href: "/tasks", label: "123대 국정과제" },
] as const;

export default function SiteHeader() {
  const pathname = usePathname();

  return (
    <header className="border-b border-foreground">
      <div className="h-1 bg-accent" aria-hidden="true" />
      <div className="mx-auto flex max-w-5xl flex-wrap items-end justify-between gap-x-6 gap-y-2 px-4 pt-5 pb-3">
        <Link href="/" className="group flex items-baseline gap-2">
          <span className="inline-block h-3 w-3 translate-y-[-2px] bg-accent" aria-hidden="true" />
          <span className="font-serif text-2xl font-black tracking-tight sm:text-3xl">국정나침반</span>
          <span className="hidden text-xs text-muted sm:inline">국정과제 언론 보도 브리핑</span>
        </Link>
        <nav aria-label="주 메뉴" className="flex gap-5 text-sm font-bold">
          {MENUS.map((m) => {
            const active = m.href === "/" ? pathname === "/" : pathname.startsWith(m.href);
            return (
              <Link
                key={m.href}
                href={m.href}
                aria-current={active ? "page" : undefined}
                className={`border-b-2 pb-1 ${active ? "border-accent" : "border-transparent text-muted hover:text-foreground"}`}
              >
                {m.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
