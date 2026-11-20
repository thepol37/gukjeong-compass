"use client";

// Design Ref: §5.1 — 모든 화면 맨 위에 보이는 상단 메뉴. 지금 보고 있는 메뉴를 진하게 표시한다.

import Link from "next/link";
import { usePathname } from "next/navigation";

const MENUS = [
  { href: "/", label: "보도 현황" },
  { href: "/tasks", label: "123대 국정과제" },
] as const;

export default function SiteHeader() {
  const pathname = usePathname();

  return (
    <header className="border-b border-foreground/10">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="text-lg font-bold">
          🧭 국정나침반
        </Link>
        <nav aria-label="주 메뉴" className="flex gap-4 text-sm">
          {MENUS.map((m) => {
            const active = m.href === "/" ? pathname === "/" : pathname.startsWith(m.href);
            return (
              <Link
                key={m.href}
                href={m.href}
                aria-current={active ? "page" : undefined}
                className={active ? "font-bold underline underline-offset-4" : "text-foreground/70 hover:underline"}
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
