// Design Ref: §5.1 — 모든 화면이 함께 쓰는 틀: 상단 메뉴 + 본문 영역.

import type { Metadata } from "next";
import SiteHeader from "./_components/SiteHeader";
import "./globals.css";

export const metadata: Metadata = {
  title: "국정나침반",
  description: "국정과제 관련 언론 보도를 한눈에 확인하는 국무총리실 국정과제 담당자용 서비스",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <SiteHeader />
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
