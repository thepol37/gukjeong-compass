// Design Ref: §6.1 404 — 없는 주소로 들어왔을 때 보여 주는 안내 화면.

import Link from "next/link";

export default function NotFound() {
  return (
    <section className="border-t-2 border-foreground py-6">
      <p className="text-xs font-bold text-accent">404</p>
      <h1 className="mt-1 font-serif text-2xl font-bold">페이지를 찾을 수 없습니다</h1>
      <p className="mt-2 text-sm text-muted">주소가 바뀌었거나 없는 페이지입니다.</p>
      <Link href="/" className="mt-4 inline-block text-sm font-bold underline decoration-accent decoration-2 underline-offset-4">
        보도 현황으로 돌아가기
      </Link>
    </section>
  );
}
