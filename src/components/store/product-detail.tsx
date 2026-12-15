"use client";

import Image from "next/image";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { addToCartAction } from "@/app/actions/cart";
import { submitProductReviewAction } from "@/app/actions/marketing";
import { useCartDrawer } from "./cart-provider";
import { formatMoney } from "@/lib/format";

export type GalleryImage = { url: string; alt: string };
export type OptionDef = { name: string; values: string[] };
export type VariantData = {
  id: number;
  title: string;
  sku: string;
  priceCents: number;
  compareAtCents: number | null;
  options: Record<string, string>;
  inventoryQty: number;
  allowBackorder?: boolean;
  imageUrl: string;
  variantImages?: string[];
};

/* ------------------------------------------------------------------ *
 * Gallery
 * ------------------------------------------------------------------ */
export function ProductGallery({
  images: initialImages,
  title,
}: {
  images: GalleryImage[];
  title: string;
}) {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [variantImages, setVariantImages] = useState<GalleryImage[] | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const uniqueInitialImages = useMemo(() => {
    const seen = new Set<string>();
    return (initialImages ?? []).filter((img) => {
      const url = img?.url?.trim();
      if (!url || seen.has(url)) return false;
      seen.add(url);
      return true;
    });
  }, [initialImages]);

  const images = variantImages ?? uniqueInitialImages;

  const scrollTo = (i: number) => {
    setActive(i);
    const node = trackRef.current?.children[i] as HTMLElement | undefined;
    node?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  };

  useEffect(() => {
    const handleVariantImages = (e: CustomEvent<string[]>) => {
      const rawUrls = e.detail;
      if (!rawUrls || rawUrls.length === 0) {
        setVariantImages(null);
        setActive(0);
        return;
      }

      const seen = new Set<string>();
      const uniqueUrls: string[] = [];
      for (const u of rawUrls) {
        const trimmed = (u || "").trim();
        if (trimmed && !seen.has(trimmed)) {
          seen.add(trimmed);
          uniqueUrls.push(trimmed);
        }
      }

      if (uniqueUrls.length === 0) {
        setVariantImages(null);
        setActive(0);
        return;
      }

      const newImages = uniqueUrls.map((url) => {
        const existing = uniqueInitialImages.find((img) => img.url === url);
        return existing || { url, alt: title };
      });

      setVariantImages(newImages);
      setActive(0);
    };
    window.addEventListener("variantImagesSelected", handleVariantImages as EventListener);
    return () => window.removeEventListener("variantImagesSelected", handleVariantImages as EventListener);
  }, [title, uniqueInitialImages]);

  const safeActive = active < images.length ? active : 0;
  const currentImage = images[safeActive] ?? images[0];

  return (
    <div className={`lg:flex ${images.length > 1 ? "lg:flex-row-reverse lg:gap-6" : ""}`}>
      <div
        className="relative aspect-square w-full overflow-hidden bg-white lg:flex-1"
        onMouseEnter={() => setZoom(true)}
        onMouseLeave={() => setZoom(false)}
      >
        {currentImage ? (
          <Image
            src={currentImage.url}
            alt={currentImage.alt}
            fill
            priority
            sizes="(max-width: 1024px) 100vw, 55vw"
            className={`object-contain p-4 transition-transform duration-700 ${zoom ? "scale-[1.12]" : "scale-100"}`}
          />
        ) : null}
        {images.length > 1 ? (
          <span className="absolute right-4 top-4 bg-white/85 px-2.5 py-1 text-[0.6rem] uppercase tracking-[0.16em] text-ink-soft">
            {safeActive + 1} / {images.length}
          </span>
        ) : null}
      </div>

      {images.length > 1 ? (
        <div className="mt-3 lg:mt-0 lg:w-24 lg:shrink-0">
          <div ref={trackRef} className="hide-scrollbar flex snap-x gap-3 overflow-x-auto lg:flex-col lg:max-h-[528px] lg:overflow-y-auto">
            {images.map((img, i) => (
              <button
                key={img.url + i}
                type="button"
                onClick={() => scrollTo(i)}
                className={`relative aspect-square w-20 shrink-0 snap-center overflow-hidden border transition lg:w-full ${
                  i === safeActive ? "border-forest" : "border-line hover:border-ink"
                }`}
                aria-label={`View image ${i + 1}`}
              >
                <Image src={img.url} alt="" fill sizes="96px" className="object-contain p-1" />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Purchase panel
 * ------------------------------------------------------------------ */
function pickVariant(variants: VariantData[], selected: Record<string, string>): VariantData | null {
  const selectedEntries = Object.entries(selected);
  return (
    variants.find((variant) => {
      const optionEntries = Object.entries(variant.options ?? {});
      return (
        optionEntries.length === selectedEntries.length &&
        selectedEntries.every(([name, value]) => variant.options[name] === value)
      );
    }) ?? null
  );
}

export function ProductPurchase({
  productId,
  title,
  options,
  variants,
  basePriceCents,
  baseCompareAtCents,
}: {
  productId: number;
  title: string;
  options: OptionDef[];
  variants: VariantData[];
  basePriceCents: number;
  baseCompareAtCents: number | null;
}) {
  const router = useRouter();
  const { open } = useCartDrawer();
  const [selected, setSelected] = useState<Record<string, string>>(() => {
    const firstAvailable = variants.find((v) => v.inventoryQty > 0 || v.allowBackorder) ?? variants[0];
    return { ...(firstAvailable?.options ?? {}) };
  });
  const [quantity, setQuantity] = useState(1);
  const [pending, setPending] = useState<"cart" | "buy" | null>(null);
  const [error, setError] = useState("");

  const variant = useMemo(() => pickVariant(variants, selected), [variants, selected]);
  const price = variant?.priceCents ?? basePriceCents;
  const compare = variant?.compareAtCents ?? baseCompareAtCents;
  const inStock = variant
    ? variant.inventoryQty > 0 || Boolean(variant.allowBackorder)
    : variants.some((v) => v.inventoryQty > 0 || Boolean(v.allowBackorder));
  const maxQty = variant ? (variant.allowBackorder ? 99 : Math.max(variant.inventoryQty, 0)) : 10;

  const isInitialMount = useRef(true);

  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    if (variant) {
      const hasColorOptions = variants.some((v) =>
        Object.entries(v.options ?? {}).some(([k]) => /colou?r/i.test(k)),
      );

      if (!hasColorOptions) {
        window.dispatchEvent(new CustomEvent("variantImagesSelected", { detail: [] }));
        return;
      }
      let rawImages = (variant.variantImages?.length ? variant.variantImages : [variant.imageUrl]).filter(Boolean);
      if (!rawImages.length) {
        const colorEntry = Object.entries(variant.options ?? {}).find(([k]) => /colou?r/i.test(k));
        if (colorEntry) {
          const match = variants.find(
            (v) =>
              Object.entries(v.options ?? {}).some(([k, val]) => /colou?r/i.test(k) && val === colorEntry[1]) &&
              v.variantImages?.length,
          );
          if (match?.variantImages?.length) {
            rawImages = match.variantImages;
          }
        }
      }

      const seen = new Set<string>();
      const uniqueImages: string[] = [];
      for (const u of rawImages) {
        const trimmed = (u || "").trim();
        if (trimmed && !seen.has(trimmed)) {
          seen.add(trimmed);
          uniqueImages.push(trimmed);
        }
      }

      window.dispatchEvent(new CustomEvent("variantImagesSelected", { detail: uniqueImages }));
    }
  }, [selected, variant, variants]);

  const select = (name: string, value: string) => {
    const candidates = variants.filter((candidate) => candidate.options[name] === value);
    const compatible = candidates.find((candidate) =>
      Object.entries(selected).every(
        ([optionName, selectedValue]) => optionName === name || candidate.options[optionName] === selectedValue,
      ),
    );
    const nextVariant =
      compatible ??
      candidates.find((candidate) => candidate.inventoryQty > 0 || candidate.allowBackorder) ??
      candidates[0];

    if (nextVariant) {
      setError("");
      setSelected({ ...nextVariant.options });
      if (!nextVariant.allowBackorder && nextVariant.inventoryQty > 0 && quantity > nextVariant.inventoryQty) {
        setQuantity(nextVariant.inventoryQty);
      }
    } else {
      setError(`The ${value} option is unavailable.`);
    }
  };

  const add = async (mode: "cart" | "buy") => {
    if (!variant || !inStock || pending !== null) return;
    setPending(mode);
    setError("");
    try {
      const res = await addToCartAction(productId, variant.id, quantity);
      if (!res.ok) {
        setError(res.error ?? "Unable to add this item to your cart.");
        return;
      }
      router.refresh();
      if (mode === "cart") {
        open({ message: `${title} added to your cart` });
      } else {
        router.push("/checkout");
      }
    } catch {
      setError("Network error adding item to cart. Please try again.");
    } finally {
      setPending(null);
    }
  };

  return (
    <div>
      <div className="flex items-baseline gap-3">
        <span className="text-3xl font-light tracking-wide">{formatMoney(price)}</span>
        {compare && compare > price ? (
          <>
            <span className="text-lg text-ink-soft line-through decoration-line">{formatMoney(compare)}</span>
            <span className="bg-forest px-2 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.16em] text-white">
              Save {formatMoney(compare - price)}
            </span>
          </>
        ) : null}
      </div>

      <p className="mt-4 flex items-center gap-2 text-sm">
        <span className={`size-2 rounded-full ${inStock ? "bg-forest" : "bg-ink/30"}`} />
        <span className={inStock ? "font-medium text-forest" : "text-ink-soft"}>
          {variant?.inventoryQty === 0 && variant?.allowBackorder
            ? "Available on backorder"
            : inStock
              ? "In Stock — ships within 1 business day"
              : "Out of Stock"}
        </span>
        {variant && variant.inventoryQty > 0 && variant.inventoryQty <= 5 ? (
          <span className="text-xs font-medium text-amber-700">Only {variant.inventoryQty} left</span>
        ) : null}
      </p>

      <div className="mt-8 space-y-7">
        {options.map((opt) => {
          if (opt.values.length <= 1) return null;

          const many = opt.values.length > 6;
          return (
            <div key={opt.name}>
              <div className="mb-3 flex items-baseline justify-between">
                <span className="label">{opt.name}</span>
                <span className="text-xs text-ink-soft">{selected[opt.name] ?? "Select"}</span>
              </div>
              {many ? (
                <select
                  value={selected[opt.name] ?? ""}
                  onChange={(e) => select(opt.name, e.target.value)}
                  className="field py-3"
                >
                  {opt.values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {opt.values.map((v) => {
                    const isHand = opt.name.toLowerCase() === "hand";
                    const isActive = selected[opt.name] === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => select(opt.name, v)}
                        className={`min-w-[3.4rem] border px-4 py-3 text-sm font-medium transition ${
                          isActive
                            ? "border-forest bg-forest text-white"
                            : "border-line bg-white text-ink hover:border-ink"
                        } ${isHand ? "rounded-full px-5" : "rounded-[2px]"}`}
                      >
                        {v}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-8">
        <div className="mb-3 flex items-baseline justify-between">
          <span className="label">Quantity</span>
          <span className="text-xs text-ink-soft">{variant?.sku}</span>
        </div>
        <div className="inline-flex items-center border border-line">
          <button
            type="button"
            onClick={() => setQuantity((q) => Math.max(1, q - 1))}
            disabled={quantity <= 1 || !inStock}
            className="px-4 py-3 transition hover:bg-paper disabled:opacity-40"
            aria-label="Decrease quantity"
          >
            −
          </button>
          <span className="w-12 text-center text-sm tabular-nums">{quantity}</span>
          <button
            type="button"
            onClick={() => setQuantity((q) => Math.min(Math.max(maxQty, 1), q + 1))}
            disabled={!inStock || quantity >= Math.max(maxQty, 1)}
            className="px-4 py-3 transition hover:bg-paper disabled:opacity-40"
            aria-label="Increase quantity"
          >
            +
          </button>
        </div>
      </div>

      {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}

      <div className="mt-6 space-y-3">
        <button
          type="button"
          onClick={() => add("cart")}
          disabled={!variant || !inStock || pending !== null}
          className="btn btn-primary w-full py-4"
        >
          {pending === "cart" ? "Adding…" : inStock ? "Add to Cart" : "Out of Stock"}
        </button>
        <button
          type="button"
          onClick={() => add("buy")}
          disabled={!variant || !inStock || pending !== null}
          className="btn btn-dark w-full py-4"
        >
          {pending === "buy" ? "Redirecting…" : "Buy Now"}
        </button>
      </div>

      {/* sticky mobile purchase bar */}
      <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-line bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-ink-soft">{Object.values(selected).join(" / ") || title}</p>
          <p className="text-sm font-semibold">{formatMoney(price * quantity)}</p>
        </div>
        <button type="button" onClick={() => add("cart")} disabled={!variant || !inStock || pending !== null} className="btn btn-primary px-6 py-3.5">
          {pending === "cart" ? "Adding…" : inStock ? "Add to Cart" : "Sold Out"}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Accordion
 * ------------------------------------------------------------------ */
export function Accordion({ items }: { items: { title: string; content: React.ReactNode }[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  return (
    <div className="divide-y divide-line border-y border-line">
      {items.map((item, i) => (
        <div key={item.title}>
          <button
            type="button"
            onClick={() => setOpenIndex(openIndex === i ? null : i)}
            className="flex w-full items-center justify-between py-4 text-left text-sm font-semibold uppercase tracking-[0.1em]"
            aria-expanded={openIndex === i}
          >
            {item.title}
            <span className="text-moss">{openIndex === i ? "−" : "+"}</span>
          </button>
          {openIndex === i ? <div className="pb-5 text-sm leading-relaxed text-ink-soft">{item.content}</div> : null}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Review Form
 * ------------------------------------------------------------------ */
export function ProductReviewForm({ productId }: { productId: number }) {
  const [state, action, pending] = useActionState(submitProductReviewAction, null);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="productId" value={productId} />
      <div>
        <label className="label mb-1.5 block" htmlFor="rev-name">Your name</label>
        <input id="rev-name" name="customerName" required minLength={2} maxLength={80} className="field" placeholder="Jordan P." />
      </div>
      <div>
        <label className="label mb-1.5 block" htmlFor="rev-rating">Rating</label>
        <select id="rev-rating" name="rating" defaultValue="5" className="field">
          <option value="5">5 stars — Excellent</option>
          <option value="4">4 stars — Good</option>
          <option value="3">3 stars — Average</option>
          <option value="2">2 stars — Fair</option>
          <option value="1">1 star — Poor</option>
        </select>
      </div>
      <div>
        <label className="label mb-1.5 block" htmlFor="rev-title">Headline</label>
        <input id="rev-title" name="title" maxLength={120} className="field" placeholder="Great feel on the course" />
      </div>
      <div>
        <label className="label mb-1.5 block" htmlFor="rev-body">Review</label>
        <textarea id="rev-body" name="body" required minLength={10} maxLength={1500} rows={3} className="field" placeholder="Share how this equipment performs..." />
      </div>
      {state ? (
        <p className={`px-3 py-2 text-xs ${state.ok ? "bg-forest/10 text-forest" : "bg-red-50 text-red-700"}`}>
          {state.message}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className="btn btn-outline w-full">
        {pending ? "Submitting…" : "Submit review"}
      </button>
    </form>
  );
}
