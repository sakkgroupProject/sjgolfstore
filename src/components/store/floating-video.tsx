"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { X, Volume2, VolumeX } from "lucide-react";

export function FloatingVideoWidget({
  src = "/pasadagolfkickback.mp4",
}: {
  src?: string;
}) {
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  if (!mounted || !visible) return null;

  return (
    <aside
      aria-label="Featured video"
      className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 w-[260px] sm:w-[320px] md:w-[360px] lg:w-[380px] animate-in fade-in slide-in-from-bottom-5 duration-500"
    >
      <div className="group relative overflow-hidden rounded-xl border border-white/20 bg-black shadow-[0_16px_45px_rgba(0,0,0,0.5)] transition-transform duration-300 hover:scale-[1.01]">
        {/* Top left badge */}


        {/* Close (cut / X) button */}
        <button
          type="button"
          onClick={() => setVisible(false)}
          className="absolute right-2.5 top-2.5 z-30 grid size-8 place-items-center rounded-full bg-black/75 text-white transition-all hover:bg-red-600 hover:scale-110 shadow-lg border border-white/20 cursor-pointer"
          title="Close video"
          aria-label="Close floating video"
        >
          <X className="size-4 stroke-[2.5]" />
        </button>

        {/* Video container */}
        <div className="relative aspect-video w-full bg-black">
          <video
            ref={videoRef}
            src={src}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            className="h-full w-full object-cover"
          />

          {/* Subtle bottom gradient overlay */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
        </div>

        {/* Bottom controls & CTA */}
        <div className="absolute bottom-2 left-2 right-2 z-30 flex items-center justify-between">
          <button
            type="button"
            onClick={toggleMute}
            className="flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-[0.62rem] font-medium text-white transition hover:bg-black backdrop-blur-md border border-white/15 cursor-pointer"
            aria-label={isMuted ? "Unmute video sound" : "Mute video sound"}
          >
            {isMuted ? <VolumeX className="size-3" /> : <Volume2 className="size-3" />}
            <span>{isMuted ? "Unmute" : "Muted"}</span>
          </button>

          <Link
            href="/kick-back"
            className="flex items-center gap-1 rounded-full bg-forest px-3 py-1 text-[0.65rem] font-bold tracking-wide text-white transition hover:bg-forest-light shadow-md border border-forest-light/40"
          >
            Shop Now →
          </Link>
        </div>
      </div>
    </aside>
  );
}
