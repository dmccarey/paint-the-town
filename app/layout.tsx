import { Suspense } from "react";
import type { Metadata } from "next";
import { AntdRegistry } from "@ant-design/nextjs-registry";
import "./globals.css";

export const metadata: Metadata = {
  title: "Paint the Town — Crowd-Sourced WebGL Mural Canvas",
  description:
    "Draw a doodle and paint it onto real Downtown Wheaton buildings as an animated WebGL community mural.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full overflow-hidden bg-slate-950 text-slate-50">
        <Suspense
          fallback={
            <div className="w-screen h-dvh bg-slate-950 flex items-center justify-center text-slate-400 text-sm">
              Loading Paint the Town…
            </div>
          }
        >
          <AntdRegistry>{children}</AntdRegistry>
        </Suspense>
      </body>
    </html>
  );
}
