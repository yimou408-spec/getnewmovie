import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "今晚这一部 · 私人选片室",
  description: "少一点纠结，多一部喜欢的电影。用自己的看过、评分和反馈，慢慢找到口味。",
  robots: {index:false,follow:false},
  appleWebApp:{capable:true,statusBarStyle:"black-translucent",title:"今晚这一部"},
  manifest:"/manifest.webmanifest",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
