import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  cartItems,
  carts,
  categories,
  discounts,
  products,
  shippingRates,
  shippingZones,
  taxRegions,
  variants,
  type Discount,
} from "@/db/schema";
import { randomBytes } from "node:crypto";
import { getCartToken, setCartToken } from "@/lib/auth";
import { getSettingsMap } from "@/lib/settings";

export type CartLine = {
  id: number;
  productId: number;
  variantId: number;
  categoryId: number;
  categorySlug: string;
  quantity: number;
  title: string;
  variantTitle: string;
  slug: string;
  sku: string;
  imageUrl: string;
  unitPriceCents: number;
  compareAtCents: number | null;
  lineTotalCents: number;
  inventoryQty: number;
  allowBackorder: boolean;
};

export type CartTotals = {
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  taxCents: number;
  taxRateBps: number;
  totalCents: number;
  itemCount: number;
  discountCode: string;
  discountLabel: string;
  freeShippingThresholdCents: number;
  shippingLabel: string;
};

export const DEFAULT_TAX_RATE_BPS = 700;
export const DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS = 10000;

/** Read-only cart lookup — safe to call from Server Components (never writes cookies). */
export async function getExistingCart(): Promise<{ id: number; token: string; discountCode: string; userId: number | null } | null> {
  const token = await getCartToken();
  if (!token) return null;
  const rows = await db.select().from(carts).where(eq(carts.token, token)).limit(1);
  return rows[0] ? { id: rows[0].id, token: rows[0].token, discountCode: rows[0].discountCode, userId: rows[0].userId } : null;
}

export async function getOrCreateCart(): Promise<{ id: number; token: string; discountCode: string }> {
  const token = await getCartToken();
  if (token) {
    const existing = await db.select().from(carts).where(eq(carts.token, token)).limit(1);
    if (existing[0]) {
      return { id: existing[0].id, token: existing[0].token, discountCode: existing[0].discountCode };
    }
  }
  const newToken = randomBytes(18).toString("hex");
  const inserted = await db.insert(carts).values({ token: newToken }).returning();
  await setCartToken(newToken);
  return { id: inserted[0].id, token: newToken, discountCode: "" };
}

/** Links the current browser cart cookie to the newly signed-in user. */
export async function attachCartToUser(userId: number): Promise<void> {
  const existing = await getExistingCart();
  if (!existing) return;
  if (existing.userId !== userId) {
    await db.update(carts).set({ userId, updatedAt: new Date() }).where(eq(carts.id, existing.id));
  }
}

export async function getCartLines(cartId: number): Promise<CartLine[]> {
  const rows = await db
    .select({
      id: cartItems.id,
      productId: cartItems.productId,
      variantId: cartItems.variantId,
      categoryId: products.categoryId,
      categorySlug: categories.slug,
      quantity: cartItems.quantity,
      title: products.title,
      slug: products.slug,
      priceCents: variants.priceCents,
      compareAtCents: variants.compareAtCents,
      sku: variants.sku,
      imageUrl: variants.imageUrl,
      options: variants.options,
      inventoryQty: variants.inventoryQty,
      allowBackorder: variants.allowBackorder,
      productImages: products.images,
    })
    .from(cartItems)
    .innerJoin(products, eq(products.id, cartItems.productId))
    .innerJoin(variants, eq(variants.id, cartItems.variantId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(and(eq(cartItems.cartId, cartId), eq(products.isActive, true)))
    .orderBy(cartItems.id);

  return rows.map((r) => {
    const optionText = Object.values(r.options ?? {}).filter(Boolean).join(" / ");
    return {
      id: r.id,
      productId: r.productId,
      variantId: r.variantId,
      categoryId: r.categoryId,
      categorySlug: r.categorySlug ?? "",
      quantity: r.quantity,
      title: r.title,
      variantTitle: optionText,
      slug: r.slug,
      sku: r.sku,
      imageUrl: r.imageUrl || r.productImages?.[0]?.url || "",
      unitPriceCents: r.priceCents,
      compareAtCents: r.compareAtCents,
      lineTotalCents: r.priceCents * r.quantity,
      inventoryQty: r.inventoryQty,
      allowBackorder: r.allowBackorder,
    };
  });
}

function getEligibleLines(discount: Discount, lines?: CartLine[]): CartLine[] {
  if (!lines?.length) return [];
  if (discount.appliesTo === "all" || !discount.appliesToRef.trim()) {
    return lines;
  }
  const refs = discount.appliesToRef
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!refs.length) return lines;

  if (discount.appliesTo === "products") {
    return lines.filter((l) => refs.includes(l.slug.toLowerCase()) || refs.includes(String(l.productId)));
  }
  if (discount.appliesTo === "collections") {
    return lines.filter((l) => refs.includes(l.categorySlug.toLowerCase()) || refs.includes(String(l.categoryId)));
  }
  return lines;
}

export function evaluateDiscountReason(
  discount: Discount | null,
  subtotalCents: number,
  itemCount: number,
  lines?: CartLine[],
): { ok: boolean; reason?: string; cents: number; label: string; freeShipping: boolean } {
  if (!discount) return { ok: false, reason: "That discount code was not found.", cents: 0, label: "", freeShipping: false };
  if (discount.status !== "active") return { ok: false, reason: "This discount code is no longer active.", cents: 0, label: "", freeShipping: false };
  const now = new Date();
  if (discount.startsAt && discount.startsAt > now) return { ok: false, reason: "This discount code is not active yet.", cents: 0, label: "", freeShipping: false };
  if (discount.endsAt && discount.endsAt < now) return { ok: false, reason: "This discount code has expired.", cents: 0, label: "", freeShipping: false };
  if (discount.usageLimit > 0 && discount.usageCount >= discount.usageLimit) {
    return { ok: false, reason: "This discount code has reached its usage limit.", cents: 0, label: "", freeShipping: false };
  }
  if (subtotalCents < discount.minSubtotalCents) {
    return {
      ok: false,
      reason: `Minimum order of $${(discount.minSubtotalCents / 100).toFixed(2)} required for ${discount.code}.`,
      cents: 0,
      label: "",
      freeShipping: false,
    };
  }

  const eligibleLines = lines ? getEligibleLines(discount, lines) : [];
  if (lines && discount.appliesTo !== "all" && discount.appliesToRef.trim() && eligibleLines.length === 0) {
    return { ok: false, reason: `Code ${discount.code} does not apply to items in your cart.`, cents: 0, label: "", freeShipping: false };
  }

  const eligibleSubtotal = lines ? eligibleLines.reduce((s, l) => s + l.lineTotalCents, 0) : subtotalCents;
  const eligibleCount = lines ? eligibleLines.reduce((s, l) => s + l.quantity, 0) : itemCount;

  if (discount.type === "percentage") {
    return {
      ok: true,
      cents: Math.round((eligibleSubtotal * discount.value) / 100),
      label: `${discount.value}% off`,
      freeShipping: false,
    };
  }
  if (discount.type === "fixed") {
    return { ok: true, cents: Math.min(discount.value, eligibleSubtotal), label: `$${(discount.value / 100).toFixed(0)} off`, freeShipping: false };
  }
  if (discount.type === "free_shipping") {
    return { ok: true, cents: 0, label: "Free shipping", freeShipping: true };
  }
  if (discount.type === "bxgy") {
    const buy = Math.max(discount.buyQuantity, 1);
    const get = Math.max(discount.getQuantity, 0);
    if (get <= 0 || eligibleCount < buy + get) {
      return {
        ok: false,
        reason: `Add at least ${buy + get} eligible items to use ${discount.code}.`,
        cents: 0,
        label: "",
        freeShipping: false,
      };
    }
    const groups = Math.floor(eligibleCount / (buy + get));
    const freeUnits = groups * get;
    let cents = 0;
    if (lines) {
      const unitPrices: number[] = [];
      for (const l of eligibleLines) {
        for (let i = 0; i < l.quantity; i += 1) unitPrices.push(l.unitPriceCents);
      }
      unitPrices.sort((a, b) => a - b);
      cents = unitPrices.slice(0, freeUnits).reduce((s, p) => s + p, 0);
    }
    return { ok: true, cents, label: `Buy ${buy} get ${get} free applied`, freeShipping: false };
  }
  return { ok: false, reason: "Unsupported discount type.", cents: 0, label: "", freeShipping: false };
}

export function evaluateDiscount(
  discount: Discount | null,
  subtotalCents: number,
  itemCount: number,
  lines?: CartLine[],
): { cents: number; label: string; freeShipping: boolean } {
  const res = evaluateDiscountReason(discount, subtotalCents, itemCount, lines);
  return { cents: res.cents, label: res.label, freeShipping: res.freeShipping };
}

export async function findDiscount(code: string): Promise<Discount | null> {
  if (!code) return null;
  const rows = await db
    .select()
    .from(discounts)
    .where(eq(discounts.code, code.trim().toUpperCase()))
    .limit(1);
  return rows[0] ?? null;
}

export async function getFreeShippingThresholdCents(): Promise<number> {
  const map = await getSettingsMap();
  const parsed = Number(map.free_shipping_threshold);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS;
}

export async function computeTotals(options: {
  lines: CartLine[];
  discountCode?: string;
  discount?: Discount | null;
  state?: string;
  country?: string;
  shippingRateId?: number | null;
}): Promise<CartTotals> {
  const subtotalCents = options.lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
  const itemCount = options.lines.reduce((sum, l) => sum + l.quantity, 0);
  const normalizedState = options.state?.trim().toUpperCase();

  const [discount, freeShippingThresholdCents, zoneRows, regionRows] = await Promise.all([
    options.discount !== undefined
      ? Promise.resolve(options.discount)
      : options.discountCode
        ? findDiscount(options.discountCode)
        : Promise.resolve(null),
    getFreeShippingThresholdCents(),
    db.select().from(shippingZones).where(eq(shippingZones.isActive, true)),
    normalizedState
      ? db
          .select()
          .from(taxRegions)
          .where(and(eq(taxRegions.region, normalizedState), eq(taxRegions.isActive, true)))
          .limit(1)
      : Promise.resolve([]),
  ]);

  const applied = evaluateDiscountReason(discount, subtotalCents, itemCount, options.lines);
  const discountCents = applied.ok ? applied.cents : 0;

  // Shipping
  let shippingCents = 0;
  let shippingLabel = "Standard Shipping";
  const country = options.country || "United States";
  const zone = zoneRows.find((z) => z.countries.includes(country)) ?? zoneRows[0];
  if (zone) {
    const rates = await db
      .select()
      .from(shippingRates)
      .where(and(eq(shippingRates.zoneId, zone.id), eq(shippingRates.isActive, true)))
      .orderBy(shippingRates.priceCents);
    const chosen = options.shippingRateId
      ? rates.find((r) => r.id === options.shippingRateId) ?? rates[0]
      : rates[0];
    if (chosen) {
      shippingLabel = chosen.name;
      shippingCents = chosen.priceCents;
      const freeOver = chosen.freeOverCents ?? (chosen.type === "price" ? freeShippingThresholdCents : null);
      if (chosen.type === "price" && freeOver !== null && subtotalCents >= freeOver) {
        shippingCents = 0;
        shippingLabel = chosen.name === "Standard Shipping" ? "Free Shipping" : chosen.name;
      }
      if (applied.freeShipping) {
        shippingCents = 0;
      }
    }
  }

  // Tax — regional rate where configured, otherwise store default
  const rateBps = regionRows[0]?.rateBps ?? DEFAULT_TAX_RATE_BPS;
  const taxableCents = Math.max(subtotalCents - discountCents, 0);
  const taxCents = Math.round((taxableCents * rateBps) / 10000);
  const totalCents = Math.max(taxableCents + shippingCents + taxCents, 0);

  return {
    subtotalCents,
    discountCents,
    shippingCents,
    taxCents,
    taxRateBps: rateBps,
    totalCents,
    itemCount,
    discountCode: applied.ok && discount ? discount.code : "",
    discountLabel: applied.ok ? applied.label : "",
    freeShippingThresholdCents,
    shippingLabel,
  };
}

export async function addLineToCart(cartId: number, productId: number, variantId: number, quantity: number) {
  const existing = await db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cartId), eq(cartItems.variantId, variantId)))
    .limit(1);
  if (existing[0]) {
    await db
      .update(cartItems)
      .set({ quantity: existing[0].quantity + quantity })
      .where(eq(cartItems.id, existing[0].id));
  } else {
    await db.insert(cartItems).values({ cartId, productId, variantId, quantity });
  }
}

export async function productIdsForCart(cartId: number): Promise<number[]> {
  const rows = await db
    .select({ productId: cartItems.productId })
    .from(cartItems)
    .where(eq(cartItems.cartId, cartId));
  return Array.from(new Set(rows.map((r) => r.productId)));
}
