"use client"; // 오류 화면은 클라이언트 컴포넌트여야 한다.

// Design Ref: §6 — 화면을 그리다 예기치 못한 오류가 나면 보여 주는 기본 안내 화면.
// 이 Next.js 버전은 다시 시도 함수 이름이 `retry` 이다 (node_modules/next/dist/docs 참고).

import { useEffect } from "react";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // 문제를 추적할 수 있도록 브라우저 콘솔에 남긴다. (화면에는 상세 내용을 보이지 않는다)
    console.error(error);
  }, [error]);

  return (
    <section className="rounded-lg border border-foreground/20 p-6">
      <h1 className="text-lg font-bold">문제가 생겼습니다</h1>
      <p className="mt-2 text-sm text-foreground/70">
        화면을 불러오는 중 오류가 났습니다. 잠시 후 다시 시도해 주세요.
      </p>
      <button
        onClick={() => retry()}
        className="mt-4 rounded bg-foreground px-4 py-2 text-sm font-medium text-background"
      >
        다시 시도
      </button>
    </section>
  );
}
