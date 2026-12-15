"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  applyDiscountAction,
  removeCartItemAction,
  removeDiscountAction,
  updateCartItemAction,
} from "@/app/actions/cart";
import { formatMoney } from "@/lib/format";

export type CartRow = {
  id: number;
  title: string;
  variantTitle: string;
  slug: string;
  sku: string;
  imageUrl: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  inventoryQty: number;
  allowBackorder?: boolean;
};

export function CartClient({
  rows,
  totals,
  initialCode,
  discountLabel = "",
  freeShippingThresholdCents = 10000,
}: {
  rows: CartRow[];
  totals: {
    subtotalCents: number;
    discountCents: number;
    shippingCents: number;
    taxCents: number;
    totalCents: number;
  };
  initialCode: string;
  discountLabel?: string;
  freeShippingThresholdCents?: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [code, setCode] = useState(initialCode);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (!rows.length) {
    return (
      <div className="wrap flex flex-col items-center gap-5 py-24 text-center">
        <div className="grid size-16 place-items-center rounded-full bg-paper-warm text-2xl">⛳</div>
        <h1 className="text-3xl">Your cart is empty</h1>
        <p className="max-w-md text-sm text-ink-soft">
          Browse clubs, balls, bags and apparel — free U.S. shipping on orders over {formatMoney(freeShippingThresholdCents)}.
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-3">
          <Link href="/shop" className="btn btn-primary">Continue shopping</Link>
          <Link href="/shop?sort=best-selling" className="btn btn-outline">Best sellers</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="wrap grid gap-12 py-12 lg:grid-cols-[1.5fr_1fr] lg:py-16">
      <div>
        <div className="hidden border-b border-line pb-3 lg:grid lg:grid-cols-[1fr_8rem_7rem_5rem] lg:gap-4">
          <span className="label">Product</span>
          <span className="label text-center">Quantity</span>
          <span className="label text-right">Total</span>
          <span />
        </div>
        <ul className="divide-y divide-line">
          {rows.map((r) => {
            const overStock = !r.allowBackorder && r.quantity > r.inventoryQty;
            const atMax = !r.allowBackorder && r.quantity >= r.inventoryQty;
            return (
              <li key={r.id} className="grid gap-4 py-6 lg:grid-cols-[1fr_8rem_7rem_5rem] lg:items-center">
                <div className="flex gap-4">
                  <Link href={`/products/${r.slug}`} className="relative size-24 shrink-0 bg-paper-warm">
                    {r.imageUrl ? <Image src={r.imageUrl} alt={r.title} fill sizes="96px" className="object-contain p-1" /> : null}
                  </Link>
                  <div className="min-w-0">
                    <Link href={`/products/${r.slug}`} className="text-sm font-semibold hover:text-forest">{r.title}</Link>
                    {r.variantTitle ? (
                      <p className="mt-1 text-xs uppercase tracking-wider text-ink-soft">{r.variantTitle}</p>
                    ) : null}
                    <p className="mt-1 text-xs text-moss">SKU {r.sku}</p>
                    <p className="mt-1.5 text-xs">
                      {overStock ? (
                        <span className="text-red-600">Only {r.inventoryQty} left in stock</span>
                      ) : r.inventoryQty > 0 ? (
                        <span className="text-forest">● In stock</span>
                      ) : (
                        <span className="text-ink-soft">○ Backordered</span>
                      )}
                    </p>
                    <p className="mt-2 text-sm lg:hidden">{formatMoney(r.lineTotalCents)}</p>
                    <button
                      type="button"
                      onClick={() =>
                        startTransition(async () => {
                          await removeCartItemAction(r.id);
                          router.refresh();
                        })
                      }
                      disabled={pending}
                      className="mt-2 text-[0.7rem] uppercase tracking-widest text-ink-soft underline decoration-line underline-offset-4 hover:text-ink"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <div className="flex lg:justify-center">
                  <div className="inline-flex items-center border border-line">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await updateCartItemAction(r.id, r.quantity - 1);
                          if (!res.ok && res.error) setMsg({ ok: false, text: res.error });
                          router.refresh();
                        })
                      }
                      className="px-3 py-2 transition hover:bg-paper disabled:opacity-40"
                      aria-label="Decrease quantity"
                    >
                      −
                    </button>
                    <span className="w-9 text-center text-sm tabular-nums">{r.quantity}</span>
                    <button
                      type="button"
                      disabled={pending || atMax}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await updateCartItemAction(r.id, r.quantity + 1);
                          if (!res.ok && res.error) setMsg({ ok: false, text: res.error });
                          router.refresh();
                        })
                      }
                      className="px-3 py-2 transition hover:bg-paper disabled:opacity-40"
                      aria-label="Increase quantity"
                    >
                      +
                    </button>
                  </div>
                </div>
                <span className="hidden text-right text-sm font-semibold lg:block">{formatMoney(r.lineTotalCents)}</span>
                <span className="hidden text-right text-xs text-ink-soft lg:block">{formatMoney(r.unitPriceCents)} ea</span>
              </li>
            );
          })}
        </ul>
        <Link href="/shop" className="mt-8 inline-block text-xs uppercase tracking-[0.16em] text-ink-soft underline decoration-line underline-offset-4 hover:text-ink">
          ← Continue shopping
        </Link>
      </div>

      <aside className="lg:sticky lg:top-28 lg:self-start">
        <div className="card p-6">
          <h2 className="text-sm font-semibold uppercase tracking-[0.16em]">Order summary</h2>
          {initialCode ? (
            <div className="mt-5 flex items-center justify-between gap-3">
              <span className="chip border-forest text-forest">
                {initialCode}
                {discountLabel ? ` · ${discountLabel}` : ""}
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    await removeDiscountAction();
                    setCode("");
                    setMsg(null);
                    router.refresh();
                  })
                }
                className="text-[0.7rem] uppercase tracking-widest text-ink-soft underline decoration-line underline-offset-4 hover:text-ink"
              >
                Remove
              </button>
            </div>
          ) : (
            <div className="mt-5 flex gap-2">
              <input
                className="field py-2.5 text-sm"
                placeholder="Discount code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const res = await applyDiscountAction(code);
                    setMsg({
                      ok: res.ok,
                      text: res.ok ? `${res.code} applied to your order` : res.error,
                    });
                    router.refresh();
                  })
                }
                className="btn btn-outline shrink-0 px-4 py-2.5"
              >
                Apply
              </button>
            </div>
          )}
          {msg ? (
            <p className={`mt-2 text-xs ${msg.ok ? "text-forest" : "text-red-600"}`}>{msg.text}</p>
          ) : null}

          <dl className="mt-5 space-y-2 border-t border-line pt-5 text-sm">
            <div className="flex justify-between"><dt className="text-ink-soft">Subtotal</dt><dd>{formatMoney(totals.subtotalCents)}</dd></div>
            {totals.discountCents > 0 ? (
              <div className="flex justify-between text-forest">
                <dt>Discount {discountLabel ? `(${discountLabel})` : ""}</dt>
                <dd>−{formatMoney(totals.discountCents)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between"><dt className="text-ink-soft">Shipping</dt><dd>{totals.shippingCents === 0 ? "Free" : formatMoney(totals.shippingCents)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-soft">Estimated tax</dt><dd>{formatMoney(totals.taxCents)}</dd></div>
            <div className="flex items-baseline justify-between border-t border-line pt-3">
              <dt className="text-base font-semibold">Total</dt>
              <dd className="text-xl font-semibold">{formatMoney(totals.totalCents)}</dd>
            </div>
          </dl>

          <Link href="/checkout" className="btn btn-primary mt-6 w-full py-4">Proceed to checkout</Link>
          <p className="mt-3 text-center text-xs text-ink-soft">
            Free U.S. shipping over {formatMoney(freeShippingThresholdCents)} · 30-day returns
          </p>
        </div>
      </aside>
    </div>
  );
}
