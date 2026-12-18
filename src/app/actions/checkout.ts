"use server";

import { revalidatePath } from "next/cache";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  cartItems,
  carts,
  discounts,
  inventoryHistory,
  newsletterSubscribers,
  notifications,
  orderEvents,
  orderItems,
  orders,
  products,
  settings,
  transactions,
  variants,
} from "@/db/schema";
import {
  computeTotals,
  getCartLines,
  getOrCreateCart,
  type CartLine,
  type CartTotals,
} from "@/lib/cart";
import { getCurrentUser, getRequestIp, rateLimit } from "@/lib/auth";
import { RATE_LIMITS } from "@/lib/auth-policy";
import { checkoutSchema, freeOrderSchema, stripeOrderSchema, fieldErrors, luhnValid } from "@/lib/validation";
import { createConfirmationToken, isStripeConfigured, stripe } from "@/lib/stripe";

export type CheckoutResult = {
  ok: boolean;
  orderNumber?: string;
  confirmationToken?: string;
  error?: string;
  errors?: Record<string, string>;
};

export type CheckoutPayload = {
  email: string;
  phone: string;
  firstName: string;
  lastName: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  shippingRateId: number;
  cardName: string;
  cardNumber: string;
  cardExpiry: string;
  cardCvc: string;
  notes: string;
  createAccount: boolean;
};

/** Test-card rule for the built-in gateway: cards ending 0000 always decline. */
function gatewayDecision(cardNumber: string): "approved" | "declined" {
  return cardNumber.replace(/\D/g, "").endsWith("0000") ? "declined" : "approved";
}

async function isGuestCheckoutAllowed(): Promise<boolean> {
  try {
    const rows = await db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, "guest_checkout"))
      .limit(1);
    return rows[0]?.value !== "false";
  } catch {
    return true;
  }
}

type OrderAddressInfo = {
  email: string;
  phone: string;
  firstName: string;
  lastName: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  notes: string;
  subscribeUpdates?: boolean;
};

let orderSeqReady = false;

async function ensureOrderSequence(): Promise<void> {
  if (orderSeqReady) return;
  await db.execute(sql`CREATE SEQUENCE IF NOT EXISTS order_number_seq START WITH 10251`);
  await db.execute(sql`
    DO $$
    DECLARE
      max_num BIGINT;
      cur_val BIGINT;
    BEGIN
      SELECT COALESCE(MAX(id), 0) + 10250 INTO max_num FROM orders;
      SELECT last_value INTO cur_val FROM order_number_seq;
      IF cur_val <= max_num THEN
        PERFORM setval('order_number_seq', max_num, true);
      END IF;
    END $$;
  `);
  orderSeqReady = true;
}

async function finalizeOrderInDb(params: {
  cartId: number;
  lines: CartLine[];
  totals: CartTotals;
  userId: number | null;
  address: OrderAddressInfo;
  payment: {
    provider: "SJ Pay" | "Stripe";
    providerTxId: string;
    amountCents: number;
    cardBrand: string;
    last4: string;
  };
}): Promise<{ ok: true; orderNumber: string; confirmationToken: string } | { ok: false; error: string }> {
  const { cartId, lines, totals, userId, address, payment } = params;

  await ensureOrderSequence();

  const outcome = await db.transaction(async (tx) => {
    // 1. Idempotency check inside transaction
    if (payment.providerTxId) {
      const existingTx = await tx
        .select({ orderId: transactions.orderId })
        .from(transactions)
        .where(eq(transactions.providerTxId, payment.providerTxId))
        .limit(1);
      if (existingTx[0]?.orderId) {
        const existingOrder = await tx
          .select({ orderNumber: orders.orderNumber, email: orders.email })
          .from(orders)
          .where(eq(orders.id, existingTx[0].orderId))
          .limit(1);
        if (existingOrder[0]) {
          return {
            ok: true as const,
            orderNumber: existingOrder[0].orderNumber,
            confirmationToken: createConfirmationToken(existingOrder[0].orderNumber, existingOrder[0].email),
          };
        }
      }
    }

    // 2. Lock variant rows in deterministic ID order (FOR UPDATE) to prevent concurrent overselling
    const sortedVariantIds = Array.from(new Set(lines.map((l) => l.variantId))).sort((a, b) => a - b);
    const lockedVariants = sortedVariantIds.length
      ? await tx
          .select({
            id: variants.id,
            inventoryQty: variants.inventoryQty,
            allowBackorder: variants.allowBackorder,
          })
          .from(variants)
          .where(inArray(variants.id, sortedVariantIds))
          .orderBy(asc(variants.id))
          .for("update")
      : [];
    const variantMap = new Map(lockedVariants.map((v) => [v.id, v]));
    const qtyByVariant = new Map<number, number>();
    for (const line of lines) {
      qtyByVariant.set(line.variantId, (qtyByVariant.get(line.variantId) ?? 0) + line.quantity);
    }

    for (const line of lines) {
      const currentVar = variantMap.get(line.variantId);
      if (!currentVar) {
        return { ok: false as const, error: `${line.title} is no longer available.` };
      }
      const totalRequested = qtyByVariant.get(line.variantId) ?? line.quantity;
      if (!currentVar.allowBackorder && totalRequested > currentVar.inventoryQty) {
        return {
          ok: false as const,
          error: `${line.title} only has ${currentVar.inventoryQty} left in stock. Please update your cart.`,
        };
      }
    }

    const seqRes = await tx.execute(sql`SELECT nextval('order_number_seq')::int AS n`);
    const nextNum = Number((seqRes.rows[0] as { n?: number } | undefined)?.n ?? 10251);
    const orderNumber = `SJ${nextNum}`;

    const inserted = await tx
      .insert(orders)
      .values({
        orderNumber,
        userId,
        email: address.email,
        phone: address.phone,
        firstName: address.firstName,
        lastName: address.lastName,
        address1: address.address1,
        address2: address.address2,
        city: address.city,
        state: address.state,
        postalCode: address.postalCode,
        country: address.country || "United States",
        shippingMethod: totals.shippingLabel || "Standard Shipping",
        shippingCents: totals.shippingCents,
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        discountCode: totals.discountCode,
        taxRate: totals.taxRateBps,
        paymentStatus: "paid",
        fulfillmentStatus: "unfulfilled",
        status: "open",
        notes: address.notes,
        isGuest: !userId,
      })
      .returning();
    const order = inserted[0];

    await tx.insert(orderItems).values(
      lines.map((l) => ({
        orderId: order.id,
        productId: l.productId,
        variantId: l.variantId,
        title: l.title,
        variantTitle: l.variantTitle,
        sku: l.sku,
        imageUrl: l.imageUrl,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        totalCents: l.lineTotalCents,
      })),
    );

    await tx.insert(transactions).values({
      orderId: order.id,
      provider: payment.provider,
      providerTxId: payment.providerTxId,
      type: "sale",
      amountCents: payment.amountCents,
      status: "success",
      cardBrand: payment.cardBrand,
      last4: payment.last4,
    });

    await tx.insert(orderEvents).values([
      {
        orderId: order.id,
        type: "placed",
        message: payment.provider === "Stripe" ? "Order placed via Stripe" : "Order placed",
        actor: address.email,
      },
      {
        orderId: order.id,
        type: "payment",
        message: `Payment approved · ${payment.provider} · ${payment.cardBrand} •••• ${payment.last4}`,
        actor: payment.provider,
      },
      { orderId: order.id, type: "email", message: "Order confirmation email queued", actor: "system" },
    ]);

    // Decrement variant inventory & increment product unitsSold
    for (const line of lines) {
      await tx
        .update(variants)
        .set({ inventoryQty: sql`GREATEST(${variants.inventoryQty} - ${line.quantity}, 0)` })
        .where(eq(variants.id, line.variantId));
      await tx
        .update(products)
        .set({ unitsSold: sql`${products.unitsSold} + ${line.quantity}` })
        .where(eq(products.id, line.productId));
    }

    const lowStock = await tx
      .select({ title: products.title, qty: variants.inventoryQty })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(sql`${variants.inventoryQty} <= 3`)
      .limit(3);
    if (lowStock.length) {
      await tx.insert(notifications).values({
        type: "inventory",
        title: `${lowStock.length} low stock variant${lowStock.length > 1 ? "s" : ""}`,
        body: lowStock.map((l) => `${l.title} (${l.qty} left)`).join(", "),
        href: "/admin/inventory",
      });
    }

    if (totals.discountCode) {
      await tx
        .update(discounts)
        .set({ usageCount: sql`${discounts.usageCount} + 1` })
        .where(
          sql`${discounts.code} = ${totals.discountCode} AND (${discounts.usageLimit} = 0 OR ${discounts.usageCount} < ${discounts.usageLimit})`,
        );
    }

    await tx.insert(inventoryHistory).values(
      lines.map((l) => {
        const prevQty = variantMap.get(l.variantId)?.inventoryQty ?? l.inventoryQty;
        return {
          variantId: l.variantId,
          productName: l.title,
          variantTitle: l.variantTitle,
          sku: l.sku,
          previousQty: prevQty,
          newQty: Math.max(prevQty - l.quantity, 0),
          adjustment: -l.quantity,
          reason: payment.provider === "Stripe" ? "Order placed via Stripe" : "Order placed",
          actor: address.email,
        };
      }),
    );

    if (address.subscribeUpdates) {
      await tx
        .insert(newsletterSubscribers)
        .values({ email: address.email, source: "checkout", status: "subscribed" })
        .onConflictDoNothing();
    }

    await tx.delete(cartItems).where(eq(cartItems.cartId, cartId));
    await tx.update(carts).set({ discountCode: "", updatedAt: new Date() }).where(eq(carts.id, cartId));

    return {
      ok: true as const,
      orderNumber,
      confirmationToken: createConfirmationToken(orderNumber, address.email),
    };
  });

  if (outcome.ok) {
    revalidatePath("/", "layout");
    revalidatePath("/admin");
  }
  return outcome;
}

export async function placeOrderAction(payload: CheckoutPayload): Promise<CheckoutResult> {
  if (isStripeConfigured()) {
    return { ok: false, error: "Please complete payment using Stripe." };
  }

  const user = await getCurrentUser();
  if (!user && !(await isGuestCheckoutAllowed())) {
    return { ok: false, error: "Please sign in to complete your order." };
  }

  const parsed = checkoutSchema.safeParse(payload);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ok: false, error: Object.values(errors)[0] ?? "Please review your details.", errors };
  }
  if (!luhnValid(parsed.data.cardNumber)) {
    return { ok: false, error: "That card number is not valid. Please check and try again.", errors: { cardNumber: "Invalid card number" } };
  }
  if (gatewayDecision(parsed.data.cardNumber) === "declined") {
    return { ok: false, error: "Your card was declined by the issuer. Please try another payment method." };
  }

  const ip = (await getRequestIp()) || "unknown";
  const limit = await rateLimit(`checkout:${ip}`, RATE_LIMITS.checkout.limit, RATE_LIMITS.checkout.windowSeconds);
  if (!limit.ok) return { ok: false, error: "Too many orders submitted right now. Please wait a moment and retry." };

  const v = parsed.data;
  const cart = await getOrCreateCart();
  const lines = await getCartLines(cart.id);
  if (!lines.length) return { ok: false, error: "Your cart is empty." };

  const totals = await computeTotals({
    lines,
    discountCode: cart.discountCode,
    state: v.state,
    country: v.country,
    shippingRateId: v.shippingRateId,
  });

  const last4 = v.cardNumber.replace(/\D/g, "").slice(-4);
  const cardBrand = v.cardNumber.trim().startsWith("3")
    ? "Amex"
    : v.cardNumber.trim().startsWith("5")
      ? "Mastercard"
      : "Visa";

  return finalizeOrderInDb({
    cartId: cart.id,
    lines,
    totals,
    userId: user?.id ?? null,
    address: {
      email: v.email,
      phone: v.phone,
      firstName: v.firstName,
      lastName: v.lastName,
      address1: v.address1,
      address2: v.address2,
      city: v.city,
      state: v.state,
      postalCode: v.postalCode,
      country: v.country || "United States",
      notes: v.notes,
      subscribeUpdates: v.createAccount,
    },
    payment: {
      provider: "SJ Pay",
      providerTxId: `txn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      amountCents: totals.totalCents,
      cardBrand,
      last4,
    },
  });
}

export type StripeOrderPayload = {
  paymentIntentId: string;
  email: string;
  phone: string;
  firstName: string;
  lastName: string;
  address1: string;
  address2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  shippingRateId: number;
  notes?: string;
  createAccount?: boolean;
};

export type CreatePaymentIntentResult = {
  ok: boolean;
  isConfigured: boolean;
  clientSecret?: string;
  paymentIntentId?: string;
  totalCents?: number;
  totals?: CartTotals;
  error?: string;
};

export async function createPaymentIntentAction(params: {
  shippingRateId: number;
  state: string;
  country: string;
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  address1?: string;
  address2?: string;
  city?: string;
  postalCode?: string;
  notes?: string;
  paymentIntentId?: string | null;
}): Promise<CreatePaymentIntentResult> {
  const user = await getCurrentUser();
  if (!user && !(await isGuestCheckoutAllowed())) {
    return { ok: false, isConfigured: isStripeConfigured(), error: "Please sign in to complete your order." };
  }

  const cart = await getOrCreateCart();
  const lines = await getCartLines(cart.id);
  if (!lines.length) {
    return { ok: false, isConfigured: isStripeConfigured(), error: "Your cart is empty." };
  }

  for (const line of lines) {
    if (!line.allowBackorder && line.quantity > line.inventoryQty) {
      return {
        ok: false,
        isConfigured: isStripeConfigured(),
        error: `${line.title} only has ${line.inventoryQty} left in stock. Please update your cart.`,
      };
    }
  }

  const totals = await computeTotals({
    lines,
    discountCode: cart.discountCode,
    state: params.state,
    country: params.country,
    shippingRateId: params.shippingRateId,
  });

  if (!stripe) {
    return {
      ok: true,
      isConfigured: false,
      totalCents: totals.totalCents,
      totals,
    };
  }

  if (totals.totalCents === 0) {
    return {
      ok: true,
      isConfigured: true,
      totalCents: 0,
      totals,
    };
  }

  if (totals.totalCents < 50) {
    return {
      ok: false,
      isConfigured: true,
      totalCents: totals.totalCents,
      totals,
      error: "Card orders must be at least $0.50 after discounts.",
    };
  }

  const metadata: Record<string, string> = {
    cartId: String(cart.id),
    userId: user ? String(user.id) : "",
    shippingRateId: String(params.shippingRateId),
    email: (params.email ?? "").slice(0, 160),
    phone: (params.phone ?? "").slice(0, 30),
    firstName: (params.firstName ?? "").slice(0, 60),
    lastName: (params.lastName ?? "").slice(0, 60),
    address1: (params.address1 ?? "").slice(0, 160),
    address2: (params.address2 ?? "").slice(0, 160),
    city: (params.city ?? "").slice(0, 80),
    state: (params.state ?? "").slice(0, 60),
    postalCode: (params.postalCode ?? "").slice(0, 16),
    country: (params.country ?? "United States").slice(0, 60),
    notes: (params.notes ?? "").slice(0, 450),
    discountCode: totals.discountCode || "",
  };

  const fullName = `${params.firstName ?? ""} ${params.lastName ?? ""}`.trim();
  const shippingParam =
    params.address1 && fullName
      ? {
          name: fullName,
          phone: params.phone || undefined,
          address: {
            line1: params.address1,
            line2: params.address2 || undefined,
            city: params.city || undefined,
            state: params.state || undefined,
            postal_code: params.postalCode || undefined,
            country: countryToIso(params.country),
          },
        }
      : undefined;

  try {
    if (params.paymentIntentId) {
      try {
        const existing = await stripe.paymentIntents.retrieve(params.paymentIntentId);
        if (
          existing &&
          existing.metadata?.cartId === String(cart.id) &&
          !["succeeded", "canceled", "processing"].includes(existing.status)
        ) {
          const updated = await stripe.paymentIntents.update(existing.id, {
            amount: totals.totalCents,
            receipt_email: params.email || undefined,
            shipping: shippingParam,
            metadata,
          });
          return {
            ok: true,
            isConfigured: true,
            clientSecret: updated.client_secret ?? undefined,
            paymentIntentId: updated.id,
            totalCents: totals.totalCents,
            totals,
          };
        }
      } catch {
        // Fall through to creating a new PaymentIntent
      }
    }

    const paymentIntent = await stripe.paymentIntents.create({
      amount: totals.totalCents,
      currency: "usd",
      automatic_payment_methods: { enabled: true },
      receipt_email: params.email || undefined,
      shipping: shippingParam,
      metadata,
    });

    return {
      ok: true,
      isConfigured: true,
      clientSecret: paymentIntent.client_secret ?? undefined,
      paymentIntentId: paymentIntent.id,
      totalCents: totals.totalCents,
      totals,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to initialize payment with Stripe.";
    return {
      ok: false,
      isConfigured: true,
      error: message,
    };
  }
}

function countryToIso(country: string | undefined): string {
  switch ((country ?? "").toLowerCase()) {
    case "canada":
      return "CA";
    case "united kingdom":
      return "GB";
    case "australia":
      return "AU";
    case "germany":
      return "DE";
    case "japan":
      return "JP";
    default:
      return "US";
  }
}

export async function placeStripeOrderAction(payload: StripeOrderPayload): Promise<CheckoutResult> {
  const user = await getCurrentUser();
  if (!user && !(await isGuestCheckoutAllowed())) {
    return { ok: false, error: "Please sign in to complete your order." };
  }

  const parsed = stripeOrderSchema.safeParse(payload);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ok: false, error: Object.values(errors)[0] ?? "Please review your details.", errors };
  }

  if (!stripe) {
    return { ok: false, error: "Stripe payment processor is not configured on the server." };
  }

  let paymentIntent;
  try {
    paymentIntent = await stripe.paymentIntents.retrieve(parsed.data.paymentIntentId, {
      expand: ["payment_method"],
    });
  } catch {
    return { ok: false, error: "Could not verify payment status with Stripe." };
  }

  if (paymentIntent.status !== "succeeded") {
    return {
      ok: false,
      error: `Payment has not been completed (Status: ${paymentIntent.status}). Please try again.`,
    };
  }

  // Fast idempotency check before checking cart (in case webhook already cleared the cart)
  const existingTx = await db
    .select({ orderId: transactions.orderId })
    .from(transactions)
    .where(eq(transactions.providerTxId, paymentIntent.id))
    .limit(1);
  if (existingTx[0]?.orderId) {
    const existingOrder = await db
      .select({ orderNumber: orders.orderNumber, email: orders.email })
      .from(orders)
      .where(eq(orders.id, existingTx[0].orderId))
      .limit(1);
    if (existingOrder[0]) {
      return {
        ok: true,
        orderNumber: existingOrder[0].orderNumber,
        confirmationToken: createConfirmationToken(existingOrder[0].orderNumber, existingOrder[0].email),
      };
    }
  }

  const ip = (await getRequestIp()) || "unknown";
  const limit = await rateLimit(`checkout:${ip}`, RATE_LIMITS.checkout.limit, RATE_LIMITS.checkout.windowSeconds);
  if (!limit.ok) return { ok: false, error: "Too many orders submitted right now. Please wait a moment and retry." };

  const v = parsed.data;
  const cart = await getOrCreateCart();
  const lines = await getCartLines(cart.id);
  if (!lines.length) return { ok: false, error: "Your cart is empty." };

  const totals = await computeTotals({
    lines,
    discountCode: cart.discountCode,
    state: v.state,
    country: v.country,
    shippingRateId: v.shippingRateId,
  });

  if (paymentIntent.currency !== "usd" || paymentIntent.amount !== totals.totalCents) {
    return {
      ok: false,
      error: "Your cart total changed after payment initialization. Please contact support with your payment ID if you were charged.",
    };
  }

  const pm = paymentIntent.payment_method as { card?: { brand?: string; last4?: string } } | null;
  const cardBrand = pm?.card?.brand
    ? pm.card.brand.charAt(0).toUpperCase() + pm.card.brand.slice(1)
    : "Card";
  const last4 = pm?.card?.last4 || "••••";

  return finalizeOrderInDb({
    cartId: cart.id,
    lines,
    totals,
    userId: user?.id ?? null,
    address: {
      email: v.email,
      phone: v.phone,
      firstName: v.firstName,
      lastName: v.lastName,
      address1: v.address1,
      address2: v.address2,
      city: v.city,
      state: v.state,
      postalCode: v.postalCode,
      country: v.country || "United States",
      notes: v.notes,
      subscribeUpdates: v.createAccount,
    },
    payment: {
      provider: "Stripe",
      providerTxId: paymentIntent.id,
      amountCents: paymentIntent.amount,
      cardBrand,
      last4,
    },
  });
}

/**
 * Fallback order finalizer used by Stripe webhooks and 3DS/redirect confirmation returns
 * when the browser callback did not complete.
 */
export async function finalizeStripeOrderFromIntent(paymentIntentId: string): Promise<CheckoutResult> {
  if (!stripe) return { ok: false, error: "Stripe is not configured." };

  const existingTx = await db
    .select({ orderId: transactions.orderId })
    .from(transactions)
    .where(eq(transactions.providerTxId, paymentIntentId))
    .limit(1);
  if (existingTx[0]?.orderId) {
    const existingOrder = await db
      .select({ orderNumber: orders.orderNumber, email: orders.email })
      .from(orders)
      .where(eq(orders.id, existingTx[0].orderId))
      .limit(1);
    if (existingOrder[0]) {
      return {
        ok: true,
        orderNumber: existingOrder[0].orderNumber,
        confirmationToken: createConfirmationToken(existingOrder[0].orderNumber, existingOrder[0].email),
      };
    }
  }

  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ["payment_method"],
  });
  if (paymentIntent.status !== "succeeded") {
    return { ok: false, error: `Payment status is ${paymentIntent.status}.` };
  }

  const meta = paymentIntent.metadata ?? {};
  const cartId = Number(meta.cartId);
  if (!Number.isInteger(cartId) || cartId <= 0) {
    return { ok: false, error: "PaymentIntent missing cart metadata." };
  }

  const cartRows = await db.select().from(carts).where(eq(carts.id, cartId)).limit(1);
  const cart = cartRows[0];
  if (!cart) return { ok: false, error: "Cart no longer exists." };

  const lines = await getCartLines(cart.id);
  if (!lines.length) return { ok: false, error: "Cart items already processed." };

  const shippingRateId = Number(meta.shippingRateId) || null;
  const totals = await computeTotals({
    lines,
    discountCode: meta.discountCode || cart.discountCode,
    state: meta.state || undefined,
    country: meta.country || "United States",
    shippingRateId,
  });

  const pm = paymentIntent.payment_method as { card?: { brand?: string; last4?: string } } | null;
  const cardBrand = pm?.card?.brand
    ? pm.card.brand.charAt(0).toUpperCase() + pm.card.brand.slice(1)
    : "Card";
  const last4 = pm?.card?.last4 || "••••";

  const userId = meta.userId ? Number(meta.userId) : cart.userId;
  const hasAmountMismatch = paymentIntent.amount !== totals.totalCents;

  const result = await finalizeOrderInDb({
    cartId: cart.id,
    lines,
    totals,
    userId: userId && Number.isInteger(userId) ? userId : null,
    address: {
      email: meta.email || paymentIntent.receipt_email || "customer@sjgolfstore.com",
      phone: meta.phone || paymentIntent.shipping?.phone || "",
      firstName: meta.firstName || paymentIntent.shipping?.name?.split(" ")[0] || "Customer",
      lastName: meta.lastName || paymentIntent.shipping?.name?.split(" ").slice(1).join(" ") || "",
      address1: meta.address1 || paymentIntent.shipping?.address?.line1 || "",
      address2: meta.address2 || paymentIntent.shipping?.address?.line2 || "",
      city: meta.city || paymentIntent.shipping?.address?.city || "",
      state: meta.state || paymentIntent.shipping?.address?.state || "",
      postalCode: meta.postalCode || paymentIntent.shipping?.address?.postal_code || "",
      country: meta.country || "United States",
      notes: hasAmountMismatch
        ? `${meta.notes ? `${meta.notes} | ` : ""}Note: Stripe captured $${(paymentIntent.amount / 100).toFixed(2)} vs cart total $${(totals.totalCents / 100).toFixed(2)}.`
        : meta.notes || "",
    },
    payment: {
      provider: "Stripe",
      providerTxId: paymentIntent.id,
      amountCents: paymentIntent.amount,
      cardBrand,
      last4,
    },
  });

  if (result.ok && hasAmountMismatch) {
    await db.insert(notifications).values({
      type: "payment",
      title: `Amount mismatch on #${result.orderNumber}`,
      body: `Stripe captured $${(paymentIntent.amount / 100).toFixed(2)} while recomputed cart total was $${(totals.totalCents / 100).toFixed(2)}.`,
      href: "/admin/orders",
    });
  }

  return result;
}

export type FreeOrderPayload = Omit<StripeOrderPayload, "paymentIntentId">;

export async function placeFreeOrderAction(payload: FreeOrderPayload): Promise<CheckoutResult> {
  const user = await getCurrentUser();
  if (!user && !(await isGuestCheckoutAllowed())) {
    return { ok: false, error: "Please sign in to complete your order." };
  }

  const parsed = freeOrderSchema.safeParse(payload);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ok: false, error: Object.values(errors)[0] ?? "Please review your details.", errors };
  }

  const ip = (await getRequestIp()) || "unknown";
  const limit = await rateLimit(`checkout:${ip}`, RATE_LIMITS.checkout.limit, RATE_LIMITS.checkout.windowSeconds);
  if (!limit.ok) return { ok: false, error: "Too many orders submitted right now. Please wait a moment and retry." };

  const v = parsed.data;
  const cart = await getOrCreateCart();
  const lines = await getCartLines(cart.id);
  if (!lines.length) return { ok: false, error: "Your cart is empty." };

  const totals = await computeTotals({
    lines,
    discountCode: cart.discountCode,
    state: v.state,
    country: v.country,
    shippingRateId: v.shippingRateId,
  });

  if (totals.totalCents !== 0) {
    return { ok: false, error: "Order total is not $0.00. Please complete payment." };
  }

  return finalizeOrderInDb({
    cartId: cart.id,
    lines,
    totals,
    userId: user?.id ?? null,
    address: {
      email: v.email,
      phone: v.phone,
      firstName: v.firstName,
      lastName: v.lastName,
      address1: v.address1,
      address2: v.address2,
      city: v.city,
      state: v.state,
      postalCode: v.postalCode,
      country: v.country || "United States",
      notes: v.notes,
      subscribeUpdates: v.createAccount,
    },
    payment: {
      provider: "SJ Pay",
      providerTxId: `free_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      amountCents: 0,
      cardBrand: "Promo",
      last4: "0000",
    },
  });
}

export async function latestOrderAction() {
  const rows = await db.select().from(orders).orderBy(desc(orders.id)).limit(1);
  return rows[0] ?? null;
}
