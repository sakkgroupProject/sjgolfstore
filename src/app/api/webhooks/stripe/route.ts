import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { and, eq, sql } from "drizzle-orm";
import { stripe } from "@/lib/stripe";
import { db } from "@/db";
import { notifications, orderEvents, orders, transactions, webhooks } from "@/db/schema";
import { finalizeStripeOrderFromIntent } from "@/app/actions/checkout";

export async function POST(req: NextRequest) {
  if (!stripe) {
    return NextResponse.json({ error: "Stripe not configured" }, { status: 500 });
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json({ error: "STRIPE_WEBHOOK_SECRET is not configured" }, { status: 500 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing stripe-signature header" }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    const rawBody = await req.text();
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Invalid signature";
    console.error("Stripe webhook signature verification failed:", msg);
    return NextResponse.json({ error: `Webhook Error: ${msg}` }, { status: 400 });
  }

  try {
    await db
      .update(webhooks)
      .set({ status: "healthy", failureCount: 0, lastReceivedAt: new Date() })
      .where(eq(webhooks.endpoint, "/api/webhooks/stripe"));

    switch (event.type) {
      case "payment_intent.succeeded": {
        const intent = event.data.object as Stripe.PaymentIntent;
        const existingTx = await db
          .select()
          .from(transactions)
          .where(eq(transactions.providerTxId, intent.id))
          .limit(1);

        if (existingTx[0]) {
          if (existingTx[0].status !== "success") {
            await db.update(transactions).set({ status: "success" }).where(eq(transactions.id, existingTx[0].id));
          }
        } else {
          // Client callback did not finalize the order; create it idempotently from PaymentIntent metadata
          await finalizeStripeOrderFromIntent(intent.id);
        }
        break;
      }

      case "payment_intent.payment_failed": {
        const intent = event.data.object as Stripe.PaymentIntent;
        const errMessage = intent.last_payment_error?.message ?? "Payment declined";
        await db.insert(notifications).values({
          type: "payment",
          title: "Stripe payment failed",
          body: `${intent.id}: ${errMessage}`,
          href: "/admin/payments",
        });
        break;
      }

      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
        if (paymentIntentId) {
          const saleTx = await db
            .select()
            .from(transactions)
            .where(and(eq(transactions.providerTxId, paymentIntentId), eq(transactions.type, "sale")))
            .limit(1);
          if (saleTx[0]?.orderId) {
            const orderId = saleTx[0].orderId;
            const existingRefunds = await db
              .select({ providerTxId: transactions.providerTxId, amountCents: transactions.amountCents })
              .from(transactions)
              .where(and(eq(transactions.orderId, orderId), eq(transactions.type, "refund")));
            const existingIds = new Set(existingRefunds.map((r) => r.providerTxId));
            let recordedTotalCents = existingRefunds.reduce((s, r) => s + r.amountCents, 0);

            let stripeRefunds: Stripe.Refund[] = charge.refunds?.data ?? [];
            try {
              const listed = await stripe.refunds.list({ charge: charge.id, limit: 25 });
              if (listed.data.length) stripeRefunds = listed.data;
            } catch {
              // Restricted keys without Refunds:Read fall back to webhook payload data
            }

            let newlyRecordedCents = 0;
            for (const r of stripeRefunds) {
              if (!r.id || existingIds.has(r.id) || (r.status !== "succeeded" && r.status !== "pending")) continue;
              existingIds.add(r.id);
              await db.insert(transactions).values({
                orderId,
                provider: "Stripe",
                providerTxId: r.id,
                type: "refund",
                amountCents: r.amount,
                status: "success",
                cardBrand: saleTx[0].cardBrand,
                last4: saleTx[0].last4,
              });
              recordedTotalCents += r.amount;
              newlyRecordedCents += r.amount;
            }

            // Fallback when refund objects are omitted/truncated on the event payload
            const deltaCents = charge.amount_refunded - recordedTotalCents;
            const fallbackTxId = `re_sync_${charge.id}_${charge.amount_refunded}`;
            if (deltaCents > 0 && !existingIds.has(fallbackTxId)) {
              await db.insert(transactions).values({
                orderId,
                provider: "Stripe",
                providerTxId: fallbackTxId,
                type: "refund",
                amountCents: deltaCents,
                status: "success",
                cardBrand: saleTx[0].cardBrand,
                last4: saleTx[0].last4,
              });
              newlyRecordedCents += deltaCents;
            }

            const isFull = charge.amount_refunded >= charge.amount;
            await db
              .update(orders)
              .set({
                paymentStatus: isFull ? "refunded" : "partially_refunded",
                status: isFull ? "refunded" : "open",
              })
              .where(eq(orders.id, orderId));

            if (newlyRecordedCents > 0) {
              await db.insert(orderEvents).values({
                orderId,
                type: "refund",
                message: `Stripe refund synced ($${(newlyRecordedCents / 100).toFixed(2)})`,
                actor: "Stripe",
              });
            }
          }
        }
        break;
      }

      default:
        break;
    }
  } catch (err) {
    console.error("Stripe webhook processing error:", err);
    try {
      await db
        .update(webhooks)
        .set({ status: "failing", failureCount: sql`${webhooks.failureCount} + 1` })
        .where(eq(webhooks.endpoint, "/api/webhooks/stripe"));
    } catch {
      /* ignore webhook status update error */
    }
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
