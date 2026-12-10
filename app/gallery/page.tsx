import { Suspense } from "react";
import CrowdCanvasApp from "@/components/CrowdCanvasApp";

export default function GalleryPage() {
  return (
    <Suspense
      fallback={
        <div className="w-screen h-dvh bg-slate-950 flex items-center justify-center text-slate-400 text-sm">
          Loading Paint the Town Submissions…
        </div>
      }
    >
      <CrowdCanvasApp initialView="gallery" />
    </Suspense>
  );
}
