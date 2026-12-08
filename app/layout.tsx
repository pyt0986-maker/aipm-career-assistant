import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI PM 跨行学习助手",
  description: "从真实经历出发，判断差距、定下学习计划",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <script async src="https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-analytics@latest/lib/analytics.global.js" />
      </head>
      <body>{children}</body>
    </html>
  );
}
