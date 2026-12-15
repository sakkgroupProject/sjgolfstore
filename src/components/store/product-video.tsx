"use client";

export function ProductVideo({ src }: { src: string }) {
  return (
    <video
      src={src}
      autoPlay
      muted
      loop
      controls
      playsInline
      preload="metadata"
      aria-label="Product demonstration video"
      className="h-full w-full rounded-sm object-cover"
    />
  );
}
