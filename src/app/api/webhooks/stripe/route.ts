import { NextRequest, NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { db } from "@/db";
import { transactions, orderEvents, orders } from "@/db/schema";
import { eq } from "drizzle-orm";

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

  let event;
  try {
    const rawBody = await req.text();
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err: any) {
    console.error("Stripe webhook signature verification failed:", err.message);
    return NextResponse.json({ error: `Webhook Error: ${err.message}` }, { status: 400 });
  }

  switch (event.type) {
    case "payment_intent.succeeded": {
      const intent = event.data.object as any;
      const existingTx = await db
        .select()
        .from(transactions)
        .where(eq(transactions.providerTxId, intent.id))
        .limit(1);

      if (existingTx[0]) {
        if (existingTx[0].status !== "success") {
          await db
            .update(transactions)
            .set({ status: "success" })
            .where(eq(transactions.id, existingTx[0].id));
        }
      }
      break;
    }

    case "payment_intent.payment_failed": {
      const intent = event.data.object as any;
      console.warn("Payment failed for Intent ID:", intent.id, intent.last_payment_error?.message);
      break;
    }

    default:
      break;
  }

  return NextResponse.json({ received: true });
}
