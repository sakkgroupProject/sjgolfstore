"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { X, Volume2, VolumeX } from "lucide-react";

export function FloatingVideoWidget({
  src = "/pasadagolfkickback.mp4",
  ctaHref = "/shop",
}: {
  src?: string;
  ctaHref?: string;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  if (dismissed) return null;

  return (
    <aside
      aria-label="Featured video"
      className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 w-[260px] sm:w-[320px] md:w-[360px] lg:w-[380px] animate-fade-up"
    >
      <div className="group relative overflow-hidden rounded-xl border border-white/20 bg-black shadow-[0_16px_45px_rgba(0,0,0,0.5)] transition-transform duration-300 hover:scale-[1.01]">
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="absolute right-2.5 top-2.5 z-30 grid size-8 place-items-center rounded-full bg-black/75 text-white transition-all hover:bg-red-600 hover:scale-110 shadow-lg border border-white/20 cursor-pointer"
          title="Close video"
          aria-label="Close floating video"
        >
          <X className="size-4 stroke-[2.5]" />
        </button>

        <div className="relative aspect-video w-full bg-black">
          <video
            ref={videoRef}
            src={src}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            aria-label="Product showcase video"
            className="h-full w-full object-cover"
          />

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
        </div>

        <div className="absolute bottom-2 left-2 right-2 z-30 flex items-center justify-between">
          <button
            type="button"
            onClick={toggleMute}
            className="flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-[0.62rem] font-medium text-white transition hover:bg-black backdrop-blur-md border border-white/15 cursor-pointer"
            aria-label={isMuted ? "Unmute video sound" : "Mute video sound"}
          >
            {isMuted ? <VolumeX className="size-3" /> : <Volume2 className="size-3" />}
            <span>{isMuted ? "Unmute" : "Mute"}</span>
          </button>

          <Link
            href={ctaHref}
            className="flex items-center gap-1 rounded-full bg-forest px-3 py-1 text-[0.65rem] font-bold tracking-wide text-white transition hover:bg-forest-light shadow-md border border-forest-light/40"
          >
            Shop Now →
          </Link>
        </div>
      </div>
    </aside>
  );
}
