"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { cartItems, carts, products, variants } from "@/db/schema";
import {
  addLineToCart,
  evaluateDiscountReason,
  findDiscount,
  getCartLines,
  getExistingCart,
  getOrCreateCart,
} from "@/lib/cart";

export async function addToCartAction(productId: number, variantId: number, quantity = 1) {
  if (!Number.isInteger(productId) || productId <= 0 || !Number.isInteger(variantId) || variantId <= 0) {
    return { ok: false as const, error: "Invalid product selection." };
  }
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 1 || qty > 99) {
    return { ok: false as const, error: "Invalid quantity." };
  }

  const rows = await db
    .select({ product: products, variant: variants })
    .from(variants)
    .innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(variants.id, variantId), eq(variants.productId, productId), eq(products.isActive, true)))
    .limit(1);

  const match = rows[0];
  if (!match) {
    return { ok: false as const, error: "This item is no longer available." };
  }

  const cart = await getOrCreateCart();
  const existingItem = await db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.variantId, variantId)))
    .limit(1);

  const nextTotalQty = (existingItem[0]?.quantity ?? 0) + qty;
  if (!match.variant.allowBackorder && nextTotalQty > match.variant.inventoryQty) {
    return {
      ok: false as const,
      error:
        match.variant.inventoryQty <= 0
          ? "This variant is currently out of stock."
          : `Only ${match.variant.inventoryQty} left in stock.`,
    };
  }

  await addLineToCart(cart.id, productId, variantId, qty);
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function updateCartItemAction(itemId: number, quantity: number) {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false as const, error: "Invalid cart item." };
  }
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty)) {
    return { ok: false as const, error: "Invalid quantity." };
  }

  const cart = await getOrCreateCart();
  if (qty <= 0) {
    await db.delete(cartItems).where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)));
    revalidatePath("/", "layout");
    return { ok: true as const };
  }

  const itemRows = await db
    .select({ item: cartItems, variant: variants, product: products })
    .from(cartItems)
    .innerJoin(variants, eq(variants.id, cartItems.variantId))
    .innerJoin(products, eq(products.id, cartItems.productId))
    .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)))
    .limit(1);

  const row = itemRows[0];
  if (!row || !row.product.isActive) {
    await db.delete(cartItems).where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)));
    revalidatePath("/", "layout");
    return { ok: false as const, error: "This item is no longer available." };
  }

  if (!row.variant.allowBackorder && qty > row.variant.inventoryQty) {
    return { ok: false as const, error: `Only ${row.variant.inventoryQty} left in stock.` };
  }

  await db
    .update(cartItems)
    .set({ quantity: qty })
    .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)));

  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function removeCartItemAction(itemId: number) {
  if (!Number.isInteger(itemId) || itemId <= 0) return { ok: false as const };
  const cart = await getOrCreateCart();
  await db.delete(cartItems).where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cart.id)));
  revalidatePath("/", "layout");
  return { ok: true as const };
}

export async function applyDiscountAction(code: string) {
  const cart = await getOrCreateCart();
  const normalized = code.trim().toUpperCase();
  if (!normalized) return { ok: false as const, error: "Enter a discount code." };

  const [found, lines] = await Promise.all([findDiscount(normalized), getCartLines(cart.id)]);
  const subtotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
  const itemCount = lines.reduce((sum, l) => sum + l.quantity, 0);

  const evaluation = evaluateDiscountReason(found, subtotalCents, itemCount, lines);
  if (!evaluation.ok) {
    return { ok: false as const, error: evaluation.reason ?? "That discount code cannot be applied." };
  }

  await db.update(carts).set({ discountCode: normalized, updatedAt: new Date() }).where(eq(carts.id, cart.id));
  revalidatePath("/", "layout");
  return { ok: true as const, code: normalized, label: evaluation.label };
}

export async function removeDiscountAction() {
  const cart = await getOrCreateCart();
  await db.update(carts).set({ discountCode: "", updatedAt: new Date() }).where(eq(carts.id, cart.id));
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function getCartCountAction() {
  const cart = await getExistingCart();
  if (!cart) return 0;
  const lines = await getCartLines(cart.id);
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}
