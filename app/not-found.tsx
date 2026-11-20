// Design Ref: §6.1 404 — 없는 주소로 들어왔을 때 보여 주는 안내 화면.

import Link from "next/link";

export default function NotFound() {
  return (
    <section className="rounded-lg border border-foreground/20 p-6">
      <h1 className="text-lg font-bold">페이지를 찾을 수 없습니다</h1>
      <p className="mt-2 text-sm text-foreground/70">주소가 바뀌었거나 없는 페이지입니다.</p>
      <Link href="/" className="mt-4 inline-block text-sm font-medium underline underline-offset-4">
        보도 현황으로 돌아가기
      </Link>
    </section>
  );
}
