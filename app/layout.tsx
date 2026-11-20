// Design Ref: §5.1 — 모든 화면이 함께 쓰는 틀: 상단 제호(마스트헤드) + 본문 영역 + 아래 안내.
// 글꼴: 제목은 Noto Serif KR(명조), 본문은 Noto Sans KR(고딕). next/font 가 글꼴 파일을 이 사이트에서 직접 내려준다.

import type { Metadata } from "next";
import { Noto_Sans_KR, Noto_Serif_KR } from "next/font/google";
import SiteHeader from "./_components/SiteHeader";
import "./globals.css";

const sans = Noto_Sans_KR({ weight: ["400", "500", "700"], variable: "--font-sans-kr", preload: false, display: "swap" });
const serif = Noto_Serif_KR({ weight: ["600", "700", "900"], variable: "--font-serif-kr", preload: false, display: "swap" });

export const metadata: Metadata = {
  title: "국정나침반",
  description: "국정과제 관련 언론 보도를 한눈에 확인하는 국무총리실 국정과제 담당자용 서비스",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`h-full antialiased ${sans.variable} ${serif.variable}`}>
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
        <SiteHeader />
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
        <footer className="border-t border-rule">
          <p className="mx-auto max-w-5xl px-4 py-5 text-xs text-muted">
            국정나침반 · 공개된 언론 보도와 국정과제 공개본을 바탕으로 AI 가 분류한 결과이며, 대응 방향은 참고용 제안입니다.
          </p>
        </footer>
      </body>
    </html>
  );
}
