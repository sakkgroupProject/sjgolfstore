"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { contactEnquiries, newsletterSubscribers, notifications, products, reviews } from "@/db/schema";
import { getRequestIp, rateLimit } from "@/lib/auth";
import { RATE_LIMITS } from "@/lib/auth-policy";
import { contactSchema, fieldErrors, subscribeSchema } from "@/lib/validation";

export type MarketingState = { ok: boolean; message: string; errors?: Record<string, string> };

export async function subscribeAction(_prev: MarketingState | null, formData: FormData): Promise<MarketingState> {
  const parsed = subscribeSchema.safeParse({
    email: String(formData.get("email") ?? ""),
    source: String(formData.get("source") ?? "footer"),
  });
  if (!parsed.success) {
    return { ok: false, message: fieldErrors(parsed.error).email ?? "Enter a valid email address." };
  }

  const ip = (await getRequestIp()) || "unknown";
  const limit = await rateLimit(`newsletter:${ip}`, RATE_LIMITS.newsletter.limit, RATE_LIMITS.newsletter.windowSeconds);
  if (!limit.ok) return { ok: false, message: "Too many requests right now. Please try again later." };

  try {
    const existing = await db
      .select({ id: newsletterSubscribers.id, status: newsletterSubscribers.status })
      .from(newsletterSubscribers)
      .where(eq(newsletterSubscribers.email, parsed.data.email))
      .limit(1);

    if (existing[0]) {
      if (existing[0].status !== "subscribed") {
        await db
          .update(newsletterSubscribers)
          .set({ status: "subscribed", source: parsed.data.source })
          .where(eq(newsletterSubscribers.id, existing[0].id));
        revalidatePath("/admin/marketing");
        return { ok: true, message: "Welcome back — your newsletter subscription is active again." };
      }
      return { ok: true, message: "You're already on the list — nothing else to do." };
    }

    await db.insert(newsletterSubscribers).values({
      email: parsed.data.email,
      source: parsed.data.source,
      status: "subscribed",
    });
    revalidatePath("/admin/marketing");
  } catch {
    return { ok: false, message: "Something went wrong. Please try again." };
  }
  return { ok: true, message: "You're on the list. Watch your inbox for new gear." };
}

export async function contactAction(_prev: MarketingState | null, formData: FormData): Promise<MarketingState> {
  const parsed = contactSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    subject: String(formData.get("subject") ?? ""),
    message: String(formData.get("message") ?? ""),
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ok: false, message: Object.values(errors)[0] ?? "Please complete every field.", errors };
  }

  const ip = (await getRequestIp()) || "unknown";
  const limit = await rateLimit(`contact:${ip}`, RATE_LIMITS.contact.limit, RATE_LIMITS.contact.windowSeconds);
  if (!limit.ok) return { ok: false, message: "Too many messages sent. Please try again later." };

  try {
    await db.insert(contactEnquiries).values({
      name: parsed.data.name,
      email: parsed.data.email,
      subject: parsed.data.subject,
      message: parsed.data.message,
    });

    const isQuote = parsed.data.subject.startsWith("Quotation:");
    await db.insert(notifications).values({
      type: "order",
      title: isQuote ? `New custom quote from ${parsed.data.name}` : `New contact enquiry from ${parsed.data.name}`,
      body: parsed.data.subject || parsed.data.email,
      href: isQuote ? "/admin/custom-orders" : "/admin/notifications",
    });

    revalidatePath("/admin/notifications");
    revalidatePath("/admin/custom-orders");
    revalidatePath("/admin/marketing");
  } catch {
    return { ok: false, message: "Unable to send your message right now. Please try again." };
  }
  return { ok: true, message: "Thanks — our team replies within one business day." };
}

export async function submitProductReviewAction(
  _prev: MarketingState | null,
  formData: FormData,
): Promise<MarketingState> {
  const productId = Number(formData.get("productId"));
  const rating = Number(formData.get("rating"));
  const customerName = String(formData.get("customerName") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();

  if (!Number.isInteger(productId) || productId <= 0) {
    return { ok: false, message: "Invalid product." };
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { ok: false, message: "Select a star rating from 1 to 5." };
  }
  if (customerName.length < 2 || customerName.length > 80) {
    return { ok: false, message: "Enter your name (2–80 characters)." };
  }
  if (body.length < 10 || body.length > 1500) {
    return { ok: false, message: "Review must be between 10 and 1500 characters." };
  }

  const ip = (await getRequestIp()) || "unknown";
  const limit = await rateLimit(`review:${ip}`, 10, 3600);
  if (!limit.ok) return { ok: false, message: "Too many reviews submitted right now." };

  const prod = await db
    .select({ id: products.id, slug: products.slug })
    .from(products)
    .where(and(eq(products.id, productId), eq(products.isActive, true)))
    .limit(1);
  if (!prod[0]) return { ok: false, message: "Product not found." };

  await db.insert(reviews).values({
    productId,
    customerName,
    rating,
    title: title.slice(0, 120),
    body,
    status: "pending",
  });

  revalidatePath("/admin/reviews");
  return { ok: true, message: "Thank you! Your review has been submitted for moderation." };
}
