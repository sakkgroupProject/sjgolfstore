"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  categories,
  contactEnquiries,
  contentBlocks,
  discounts,
  inventoryHistory,
  notifications,
  orderEvents,
  orders,
  pages,
  productOptions,
  products,
  reviews,
  settings,
  shippingRates,
  shippingZones,
  staffUsers,
  taxRegions,
  transactions,
  users,
  variants,
  webhooks,
  type ProductImage,
  type UserRow,
} from "@/db/schema";
import { can, getRequestIp, hashPassword, requireStaff } from "@/lib/auth";
import { stripe } from "@/lib/stripe";
import { dollarsToCents, slugify } from "@/lib/format";

async function requireAdminActor(permission?: string): Promise<UserRow> {
  const user = await requireStaff();
  if (!user) {
    throw new Error("Unauthorized: admin or staff session required.");
  }
  if (permission && user.role !== "admin") {
    const staffRows = await db
      .select({ permissions: staffUsers.permissions })
      .from(staffUsers)
      .where(eq(staffUsers.email, user.email))
      .limit(1);
    const perms = staffRows[0]?.permissions ?? [];
    const allowed = perms.length > 0 ? perms.includes("*") || perms.includes(permission) : can(user, permission);
    if (!allowed) {
      throw new Error("Forbidden: insufficient permissions.");
    }
  }
  return user;
}

async function log(actor: string, action: string, resource: string, detail: string) {
  const ip = (await getRequestIp()) || "127.0.0.1";
  await db.insert(auditLogs).values({ actor, action, resource, detail, ip });
}

async function nextProductSequence(): Promise<number> {
  const rows = await db.select({ sku: products.sku }).from(products);
  return (
    rows.reduce((highest, row) => {
      const match = /^SJ-(\d+)$/i.exec(row.sku);
      return Math.max(highest, match ? Number(match[1]) : 0);
    }, 1053) + 1
  );
}

function barcodeForSequence(sequence: number): string {
  const base = `200${String(sequence).padStart(9, "0")}`;
  const checkDigit = base.split("").reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
  return `${base}${(10 - (checkDigit % 10)) % 10}`;
}

/* ------------------------- products ------------------------- */

export async function saveProductAction(formData: FormData) {
  const actor = await requireAdminActor("products.edit");
  const id = Number(formData.get("id") ?? 0);
  const title = String(formData.get("title") ?? "").trim();
  if (!title) return;

  const existing = id
    ? (await db.select().from(products).where(eq(products.id, id)).limit(1))[0]
    : undefined;
  const generatedSequence = existing ? 0 : await nextProductSequence();

  const rawImageUrls = String(formData.get("images") ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const uniqueUrls = Array.from(new Set(rawImageUrls));
  const images = uniqueUrls.map((url, i) => ({ url, alt: `${title} — view ${i + 1}` }) as ProductImage);

  const tags = String(formData.get("tags") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const specs = String(formData.get("specs") ?? "")
    .split("\n")
    .map((line) => line.split("|"))
    .filter((parts) => parts.length === 2)
    .map((parts) => ({ label: parts[0].trim(), value: parts[1].trim() }));

  let slug = slugify(String(formData.get("slug") ?? "").trim() || title) || `product-${Date.now()}`;
  const slugConflict = await db.select({ id: products.id }).from(products).where(eq(products.slug, slug)).limit(1);
  if (slugConflict[0] && slugConflict[0].id !== id) {
    slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
  }

  const submittedSku = String(formData.get("sku") ?? "").trim();
  const submittedBarcode = String(formData.get("barcode") ?? "").trim();

  const payload = {
    title,
    slug,
    brand: String(formData.get("brand") ?? "SJ Golf").trim() || "SJ Golf",
    shortDescription: String(formData.get("shortDescription") ?? ""),
    description: String(formData.get("description") ?? ""),
    categoryId: Math.max(1, Number(formData.get("categoryId") ?? 1) || 1),
    productType: String(formData.get("productType") ?? ""),
    priceCents: Math.max(0, dollarsToCents(String(formData.get("price") ?? "0"))),
    compareAtCents: formData.get("compareAt") ? Math.max(0, dollarsToCents(String(formData.get("compareAt")))) : null,
    costCents: Math.max(0, dollarsToCents(String(formData.get("cost") ?? "0"))),
    sku: submittedSku || existing?.sku || `SJ-${generatedSequence}`,
    barcode: submittedBarcode || existing?.barcode || barcodeForSequence(generatedSequence),
    tags,
    images,
    videoUrl: String(formData.get("videoUrl") ?? ""),
    specs,
    gender: String(formData.get("gender") ?? "Unisex"),
    clubType: String(formData.get("clubType") ?? ""),
    shaft: String(formData.get("shaft") ?? ""),
    loft: String(formData.get("loft") ?? ""),
    weightGrams: Math.max(0, Number(formData.get("weightGrams") ?? 0) || 0),
    isFeatured: formData.get("isFeatured") === "on",
    isActive: formData.get("isActive") === "on",
    seoTitle: String(formData.get("seoTitle") ?? ""),
    seoDescription: String(formData.get("seoDescription") ?? ""),
    updatedAt: new Date(),
  };

  let productId = id;
  if (id) {
    await db.update(products).set(payload).where(eq(products.id, id));
  } else {
    const inserted = await db.insert(products).values(payload).returning();
    productId = inserted[0].id;
  }

  // Options + non-destructive variant sync (preserves existing variant IDs where title/SKU matches)
  const optionNames = formData.getAll("optionName").map(String);
  const optionValues = formData.getAll("optionValues").map(String);
  const cleanOptions = optionNames
    .map((name, i) => ({
      name: name.trim(),
      values: optionValues[i] ? optionValues[i].split(",").map((v) => v.trim()).filter(Boolean) : [],
    }))
    .filter((o) => o.name && o.values.length);

  const existingVariants = await db.select().from(variants).where(eq(variants.productId, productId));
  await db.delete(productOptions).where(eq(productOptions.productId, productId));

  const variantSkus = formData.getAll("variantSku").map(String);
  const variantPrices = formData.getAll("variantPrice").map(String);
  const variantStock = formData.getAll("variantStock").map(String);
  const variantImageUrls = formData.getAll("variantImageUrl").map(String);

  const desiredVariants = cleanOptions.length
    ? cleanOptions
        .reduce<Record<string, string>[]>(
          (acc, o) => acc.flatMap((prev) => o.values.map((v) => ({ ...prev, [o.name]: v }))),
          [{}],
        )
        .map((combo, vi) => {
          const variantTitle = Object.values(combo).join(" / ") || "Standard";
          const rawVImages = variantImageUrls[vi]
            ? variantImageUrls[vi].split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
            : [];
          const uniqueVImages = Array.from(new Set(rawVImages)).slice(0, 2);
          const defaultImages = images.slice(0, 2).map((img) => img.url);
          const finalVariantImages = uniqueVImages.length > 0 ? uniqueVImages : existing ? [] : defaultImages;
          const finalImageUrl = finalVariantImages[0] || images[0]?.url || "";

          return {
            title: variantTitle,
            sku: variantSkus[vi]?.trim() || `${payload.sku}-${vi + 1}`,
            priceCents: variantPrices[vi] ? Math.max(0, dollarsToCents(variantPrices[vi])) : payload.priceCents,
            costCents: payload.costCents,
            compareAtCents: payload.compareAtCents,
            options: combo,
            inventoryQty: Math.max(0, Number(variantStock[vi] ?? 0) || 0),
            weightGrams: payload.weightGrams,
            imageUrl: finalImageUrl,
            variantImages: finalVariantImages,
            position: vi,
          };
        })
    : [
        (() => {
          const rawVImages = variantImageUrls[0]
            ? variantImageUrls[0].split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
            : [];
          const uniqueVImages = Array.from(new Set(rawVImages)).slice(0, 2);
          const defaultImages = images.slice(0, 2).map((img) => img.url);
          const finalVariantImages = uniqueVImages.length > 0 ? uniqueVImages : existing ? [] : defaultImages;
          const finalImageUrl = finalVariantImages[0] || images[0]?.url || "";
          return {
            title: "Standard",
            sku: variantSkus[0]?.trim() || `${payload.sku}-1`,
            priceCents: variantPrices[0] ? Math.max(0, dollarsToCents(variantPrices[0])) : payload.priceCents,
            costCents: payload.costCents,
            compareAtCents: payload.compareAtCents,
            options: {} as Record<string, string>,
            inventoryQty: Math.max(0, Number(variantStock[0] ?? 10) || 0),
            weightGrams: payload.weightGrams,
            imageUrl: finalImageUrl,
            variantImages: finalVariantImages,
            position: 0,
          };
        })(),
      ];

  if (cleanOptions.length) {
    await db.insert(productOptions).values(
      cleanOptions.map((o, i) => ({ productId, name: o.name, values: o.values, position: i })),
    );
  }

  const matchedExistingIds = new Set<number>();
  for (const desired of desiredVariants) {
    const match = existingVariants.find(
      (ev) => !matchedExistingIds.has(ev.id) && (ev.sku === desired.sku || ev.title === desired.title),
    );
    if (match) {
      matchedExistingIds.add(match.id);
      await db
        .update(variants)
        .set({ ...desired, allowBackorder: match.allowBackorder, barcode: match.barcode })
        .where(eq(variants.id, match.id));
    } else {
      await db.insert(variants).values({ ...desired, productId });
    }
  }

  const obsoleteIds = existingVariants.filter((ev) => !matchedExistingIds.has(ev.id)).map((ev) => ev.id);
  if (obsoleteIds.length) {
    await db.delete(variants).where(inArray(variants.id, obsoleteIds));
  }

  await log(actor.email, id ? "Updated Product" : "Created Product", title, `Price: $${(payload.priceCents / 100).toFixed(2)}`);
  revalidatePath("/admin/products");
  revalidatePath(`/products/${payload.slug}`);
  revalidatePath("/", "layout");
  redirect(`/admin/products/${productId}`);
}

export async function deleteProductAction(formData: FormData) {
  const actor = await requireAdminActor("products.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;

  await db.delete(variants).where(eq(variants.productId, id));
  await db.delete(productOptions).where(eq(productOptions.productId, id));
  await db.delete(products).where(eq(products.id, id));
  await log(actor.email, "Deleted Product", `#${id}`, "Product and variants removed");
  revalidatePath("/admin/products");
  redirect("/admin/products");
}

export async function toggleProductAction(formData: FormData) {
  const actor = await requireAdminActor("products.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const next = formData.get("next") === "1";
  await db.update(products).set({ isActive: next }).where(eq(products.id, id));
  await log(actor.email, next ? "Published Product" : "Unpublished Product", `#${id}`, "");
  revalidatePath("/admin/products");
}

export async function duplicateProductAction(formData: FormData) {
  const actor = await requireAdminActor("products.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const rows = await db.select().from(products).where(eq(products.id, id)).limit(1);
  if (!rows[0]) return;
  const source = rows[0];
  const suffix = Date.now().toString(36).slice(-4);
  const inserted = await db
    .insert(products)
    .values({
      ...source,
      id: undefined as unknown as number,
      title: `${source.title} (Copy)`,
      slug: `${source.slug}-copy-${suffix}`,
      sku: `${source.sku}-C${suffix.toUpperCase()}`,
      isActive: false,
    })
    .returning();
  const newId = inserted[0].id;
  const [srcVariants, srcOptions] = await Promise.all([
    db.select().from(variants).where(eq(variants.productId, id)),
    db.select().from(productOptions).where(eq(productOptions.productId, id)),
  ]);
  if (srcVariants.length) {
    await db.insert(variants).values(
      srcVariants.map((v) => ({
        ...v,
        id: undefined as unknown as number,
        productId: newId,
        sku: `${v.sku}-C${suffix.toUpperCase()}`,
      })),
    );
  }
  if (srcOptions.length) {
    await db.insert(productOptions).values(srcOptions.map((o) => ({ ...o, id: undefined as unknown as number, productId: newId })));
  }
  await log(actor.email, "Duplicated Product", source.title, `New product #${newId}`);
  revalidatePath("/admin/products");
}

/* ------------------------- collections ------------------------- */

export async function saveCategoryAction(formData: FormData) {
  const actor = await requireAdminActor("products.edit");
  const id = Number(formData.get("id") ?? 0);
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return;

  const slug = slugify(String(formData.get("slug") ?? "").trim() || name);
  const payload = {
    name,
    slug,
    tagline: String(formData.get("tagline") ?? ""),
    description: String(formData.get("description") ?? ""),
    imageUrl: String(formData.get("imageUrl") ?? ""),
    sortOrder: Number(formData.get("sortOrder") ?? 0) || 0,
    seoTitle: String(formData.get("seoTitle") ?? ""),
    seoDescription: String(formData.get("seoDescription") ?? ""),
    isActive: formData.get("isActive") === "on",
  };

  if (id > 0) {
    await db.update(categories).set(payload).where(eq(categories.id, id));
  } else {
    await db.insert(categories).values(payload).onConflictDoNothing();
  }
  await log(actor.email, id > 0 ? "Updated Collection" : "Created Collection", name, slug);
  revalidatePath("/admin/collections");
  revalidatePath("/admin/seo");
  revalidatePath("/", "layout");
}

/* ------------------------- inventory ------------------------- */

export async function adjustInventoryAction(formData: FormData) {
  const actor = await requireAdminActor("inventory.edit");
  const variantId = Number(formData.get("variantId"));
  const delta = Number(formData.get("delta") ?? 0);
  if (!Number.isInteger(variantId) || variantId <= 0 || !Number.isInteger(delta) || delta === 0) return;

  const reason = String(formData.get("reason") ?? "Manual adjustment");
  const notes = String(formData.get("notes") ?? "");
  const rows = await db.select().from(variants).where(eq(variants.id, variantId)).limit(1);
  const variant = rows[0];
  if (!variant) return;
  const previous = variant.inventoryQty;
  const next = Math.max(previous + delta, 0);
  await db.update(variants).set({ inventoryQty: next }).where(eq(variants.id, variantId));
  const productRow = await db.select({ title: products.title }).from(products).where(eq(products.id, variant.productId)).limit(1);
  await db.insert(inventoryHistory).values({
    variantId,
    productName: productRow[0]?.title ?? "",
    variantTitle: variant.title,
    sku: variant.sku,
    previousQty: previous,
    newQty: next,
    adjustment: delta,
    reason,
    actor: actor.email,
    notes,
  });
  await log(actor.email, "Adjusted Inventory", `${productRow[0]?.title ?? ""} · ${variant.sku}`, `${previous} → ${next}`);
  revalidatePath("/admin/inventory");
}

/* ------------------------- orders ------------------------- */

export async function updateOrderFulfillmentAction(formData: FormData) {
  const actor = await requireAdminActor("orders.edit");
  const orderId = Number(formData.get("orderId"));
  if (!Number.isInteger(orderId) || orderId <= 0) return;

  const fulfillmentStatus = String(formData.get("fulfillmentStatus") ?? "processing");
  const carrier = String(formData.get("carrier") ?? "");
  const trackingNumber = String(formData.get("trackingNumber") ?? "");
  await db
    .update(orders)
    .set({
      fulfillmentStatus,
      carrier,
      trackingNumber,
      status: fulfillmentStatus === "delivered" ? "complete" : fulfillmentStatus === "cancelled" ? "cancelled" : "processing",
    })
    .where(eq(orders.id, orderId));
  await db.insert(orderEvents).values({
    orderId,
    type: "fulfillment",
    message: trackingNumber ? `Shipped via ${carrier} · ${trackingNumber}` : `Fulfillment updated to ${fulfillmentStatus}`,
    actor: actor.email,
  });
  await log(actor.email, "Updated Order", `#${orderId}`, `Fulfillment: ${fulfillmentStatus}`);
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/orders");
}

export async function refundOrderAction(formData: FormData) {
  const actor = await requireAdminActor("orders.refund");
  const orderId = Number(formData.get("orderId"));
  const amount = dollarsToCents(String(formData.get("amount") ?? "0"));
  const reason = String(formData.get("reason") ?? "Customer return");

  if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(amount) || amount <= 0) {
    return;
  }

  const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const order = rows[0];
  if (!order) return;

  const orderTx = await db.select().from(transactions).where(eq(transactions.orderId, orderId));
  const totalRefundedSoFar = orderTx
    .filter((t) => t.type === "refund" && t.status === "success")
    .reduce((sum, t) => sum + t.amountCents, 0);

  const remainingRefundable = Math.max(order.totalCents - totalRefundedSoFar, 0);
  if (amount > remainingRefundable) {
    throw new Error(`Refund amount exceeds remaining refundable balance ($${(remainingRefundable / 100).toFixed(2)}).`);
  }

  const saleTx = orderTx.find((t) => t.type === "sale" && t.status === "success");
  let provider = saleTx?.provider || "SJ Pay";
  let providerTxId = `rfnd_${Date.now().toString(36)}`;

  if (saleTx?.provider === "Stripe" && saleTx.providerTxId) {
    if (!stripe) {
      throw new Error("Stripe is not configured on the server; cannot issue live refund.");
    }
    const stripeRefund = await stripe.refunds.create({
      payment_intent: saleTx.providerTxId,
      amount,
      reason: "requested_by_customer",
      metadata: { orderId: String(order.id), orderNumber: order.orderNumber, adminReason: reason },
    });
    provider = "Stripe";
    providerTxId = stripeRefund.id;
  }

  const newTotalRefunded = totalRefundedSoFar + amount;
  const isFullRefund = newTotalRefunded >= order.totalCents;

  await db.insert(transactions).values({
    orderId,
    provider,
    providerTxId,
    type: "refund",
    amountCents: amount,
    status: "success",
    cardBrand: saleTx?.cardBrand ?? "Card",
    last4: saleTx?.last4 ?? "••••",
  });
  await db
    .update(orders)
    .set({
      paymentStatus: isFullRefund ? "refunded" : "partially_refunded",
      status: isFullRefund ? "refunded" : order.status,
      fulfillmentStatus: isFullRefund ? "cancelled" : order.fulfillmentStatus,
    })
    .where(eq(orders.id, orderId));
  await db.insert(orderEvents).values({
    orderId,
    type: "refund",
    message: `Refunded $${(amount / 100).toFixed(2)} via ${provider} — ${reason}`,
    actor: actor.email,
  });
  await db.insert(notifications).values({
    type: "refund",
    title: `Refund processed on ${order.orderNumber}`,
    body: `$${(amount / 100).toFixed(2)} (${provider}) — ${reason}`,
    href: `/admin/orders/${orderId}`,
  });
  await log(actor.email, "Processed Refund", order.orderNumber, `$${(amount / 100).toFixed(2)} via ${provider} — ${reason}`);
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/payments");
  revalidatePath("/admin/orders");
}

/* ------------------------- discounts ------------------------- */

export async function saveDiscountAction(formData: FormData) {
  const actor = await requireAdminActor("discounts.edit");
  const code = String(formData.get("code") ?? "").toUpperCase().trim();
  if (!code) return;
  const rawType = String(formData.get("type") ?? "percentage");
  const type = ["percentage", "fixed", "free_shipping", "bxgy"].includes(rawType) ? rawType : "percentage";
  const rawStatus = String(formData.get("status") ?? "active");
  const status = ["active", "scheduled", "disabled"].includes(rawStatus) ? rawStatus : "active";
  const starts = String(formData.get("startsAt") ?? "").trim();
  const ends = String(formData.get("endsAt") ?? "").trim();
  const rawAppliesTo = String(formData.get("appliesTo") ?? "all");
  const appliesTo = ["all", "products", "collections"].includes(rawAppliesTo) ? rawAppliesTo : "all";
  const rawPct = Number(formData.get("value") ?? 0);
  const parsedValue = type === "percentage"
    ? (Number.isFinite(rawPct) ? Math.min(100, Math.max(0, Math.round(rawPct))) : 0)
    : type === "fixed"
      ? Math.max(0, dollarsToCents(String(formData.get("value") ?? "0")))
      : 0;

  const startsAt = starts ? new Date(`${starts}T00:00:00.000Z`) : null;
  const endsAt = ends ? new Date(`${ends}T23:59:59.999Z`) : null;

  const values = {
    code,
    description: String(formData.get("description") ?? ""),
    type,
    value: parsedValue,
    minSubtotalCents: Math.max(0, dollarsToCents(String(formData.get("minSubtotal") ?? "0"))),
    buyQuantity: Math.max(0, Math.floor(Number(formData.get("buyQuantity") ?? 0) || 0)),
    getQuantity: Math.max(0, Math.floor(Number(formData.get("getQuantity") ?? 0) || 0)),
    appliesTo,
    appliesToRef: String(formData.get("appliesToRef") ?? "").trim(),
    usageLimit: Math.max(0, Math.floor(Number(formData.get("usageLimit") ?? 0) || 0)),
    status,
    startsAt: startsAt && !Number.isNaN(startsAt.getTime()) ? startsAt : null,
    endsAt: endsAt && !Number.isNaN(endsAt.getTime()) ? endsAt : null,
  };
  const existing = await db.select().from(discounts).where(eq(discounts.code, code)).limit(1);
  if (existing[0]) await db.update(discounts).set(values).where(eq(discounts.id, existing[0].id));
  else await db.insert(discounts).values(values);
  await log(actor.email, "Saved Discount", code, `${type} · ${values.status}`);
  revalidatePath("/admin/discounts");
}

export async function toggleDiscountAction(formData: FormData) {
  const actor = await requireAdminActor("discounts.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const next = String(formData.get("next") ?? "active");
  await db.update(discounts).set({ status: next }).where(eq(discounts.id, id));
  await log(actor.email, "Toggled Discount", `#${id}`, next);
  revalidatePath("/admin/discounts");
}

export async function deleteDiscountAction(formData: FormData) {
  const actor = await requireAdminActor("discounts.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  await db.delete(discounts).where(eq(discounts.id, id));
  await log(actor.email, "Deleted Discount", `#${id}`, "");
  revalidatePath("/admin/discounts");
}

/* ------------------------- content / settings ------------------------- */

export async function saveContentAction(formData: FormData) {
  const actor = await requireAdminActor("content.edit");
  const key = String(formData.get("key") ?? "");
  if (!key) return;
  const intent = String(formData.get("intent") ?? "");
  const isPublished =
    intent === "draft" ? false : intent === "publish" ? true : formData.get("isPublished") === "on";

  await db
    .update(contentBlocks)
    .set({
      eyebrow: String(formData.get("eyebrow") ?? ""),
      title: String(formData.get("title") ?? ""),
      subtitle: String(formData.get("subtitle") ?? ""),
      body: String(formData.get("body") ?? ""),
      imageUrl: String(formData.get("imageUrl") ?? ""),
      ctaLabel: String(formData.get("ctaLabel") ?? ""),
      ctaHref: String(formData.get("ctaHref") ?? ""),
      data: {
        secondaryLabel: String(formData.get("secondaryLabel") ?? ""),
        secondaryHref: String(formData.get("secondaryHref") ?? ""),
        item1Title: String(formData.get("item1Title") ?? ""),
        item1Body: String(formData.get("item1Body") ?? ""),
        item2Title: String(formData.get("item2Title") ?? ""),
        item2Body: String(formData.get("item2Body") ?? ""),
        item3Title: String(formData.get("item3Title") ?? ""),
        item3Body: String(formData.get("item3Body") ?? ""),
      },
      isPublished,
    })
    .where(eq(contentBlocks.key, key));
  await log(actor.email, "Published Content", key, isPublished ? "Published" : "Saved as draft");
  revalidatePath("/", "layout");
  revalidatePath("/admin/content");
}

export async function savePageAction(formData: FormData) {
  const actor = await requireAdminActor("content.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  await db
    .update(pages)
    .set({
      title: String(formData.get("title") ?? ""),
      body: String(formData.get("body") ?? ""),
      seoTitle: String(formData.get("seoTitle") ?? ""),
      seoDescription: String(formData.get("seoDescription") ?? ""),
      updatedAt: new Date(),
    })
    .where(eq(pages.id, id));
  await log(actor.email, "Updated Page", String(formData.get("title") ?? id), "Page content saved");
  revalidatePath("/admin/content");
  revalidatePath("/admin/seo");
  revalidatePath("/", "layout");
}

export async function saveSettingsAction(formData: FormData) {
  const actor = await requireAdminActor("settings.edit");
  const entries = Array.from(formData.entries()).filter(([k]) => k.startsWith("setting__"));
  for (const [key, value] of entries) {
    const settingKey = key.replace("setting__", "");
    await db
      .insert(settings)
      .values({ key: settingKey, value: String(value), group: "store", label: settingKey })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: String(value) },
      });
  }
  await log(actor.email, "Updated Settings", "Store settings", `${entries.length} values saved`);
  revalidatePath("/admin/settings");
  revalidatePath("/admin/seo");
  revalidatePath("/admin/marketing");
  revalidatePath("/", "layout");
}

export async function saveTaxRegionAction(formData: FormData) {
  const actor = await requireAdminActor("tax.edit");
  const region = String(formData.get("region") ?? "").trim().toUpperCase();
  if (!region) return;
  const rateNum = Number(formData.get("rate") ?? 0);
  const rateBps = Number.isFinite(rateNum) && rateNum >= 0 ? Math.round(rateNum * 100) : 0;
  await db
    .insert(taxRegions)
    .values({ region, label: String(formData.get("label") ?? region), rateBps })
    .onConflictDoNothing();
  await log(actor.email, "Added Tax Region", region, `${(rateBps / 100).toFixed(2)}%`);
  revalidatePath("/admin/tax");
}

export async function toggleTaxRegionAction(formData: FormData) {
  const actor = await requireAdminActor("tax.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const next = formData.get("next") === "1";
  await db.update(taxRegions).set({ isActive: next }).where(eq(taxRegions.id, id));
  await log(actor.email, "Toggled Tax Region", `#${id}`, next ? "active" : "inactive");
  revalidatePath("/admin/tax");
}

export async function saveShippingRateAction(formData: FormData) {
  const actor = await requireAdminActor("shipping.edit");
  const zoneId = Number(formData.get("zoneId"));
  const name = String(formData.get("name") ?? "").trim();
  if (!name || !Number.isInteger(zoneId) || zoneId <= 0) return;
  await db.insert(shippingRates).values({
    zoneId,
    name,
    description: String(formData.get("description") ?? ""),
    type: String(formData.get("type") ?? "flat"),
    priceCents: Math.max(0, dollarsToCents(String(formData.get("price") ?? "0"))),
    freeOverCents: formData.get("freeOver") ? Math.max(0, dollarsToCents(String(formData.get("freeOver")))) : null,
    transitDays: String(formData.get("transitDays") ?? "3-7 business days"),
  });
  await log(actor.email, "Created Shipping Rate", name, `Zone #${zoneId}`);
  revalidatePath("/admin/shipping");
}

export async function toggleShippingRateAction(formData: FormData) {
  const actor = await requireAdminActor("shipping.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  await db.update(shippingRates).set({ isActive: formData.get("next") === "1" }).where(eq(shippingRates.id, id));
  await log(actor.email, "Toggled Shipping Rate", `#${id}`, "");
  revalidatePath("/admin/shipping");
}

export async function deleteShippingRateAction(formData: FormData) {
  const actor = await requireAdminActor("shipping.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  await db.delete(shippingRates).where(eq(shippingRates.id, id));
  await log(actor.email, "Deleted Shipping Rate", `#${id}`, "");
  revalidatePath("/admin/shipping");
}

export async function saveZoneAction(formData: FormData) {
  const actor = await requireAdminActor("shipping.edit");
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return;
  await db.insert(shippingZones).values({
    name,
    countries: String(formData.get("countries") ?? "")
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean),
  });
  await log(actor.email, "Created Shipping Zone", name, "");
  revalidatePath("/admin/shipping");
}

/* ------------------------- people & enquiries ------------------------- */

export async function saveStaffAction(formData: FormData) {
  const actor = await requireAdminActor("staff.edit");
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").toLowerCase().trim();
  const initialPassword = String(formData.get("password") ?? "");
  if (!name || !email) return;

  const role = String(formData.get("role") ?? "Order Manager");
  const permissions = formData.getAll("permissions").map(String);
  const twoFactorEnabled = formData.get("twoFactorEnabled") === "on";

  await db
    .insert(staffUsers)
    .values({ name, email, role, permissions, twoFactorEnabled })
    .onConflictDoNothing();

  // Also provision or elevate the user login account so staff can sign in
  const existingUser = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existingUser[0]) {
    if (existingUser[0].role === "customer") {
      await db.update(users).set({ role: "staff" }).where(eq(users.id, existingUser[0].id));
    }
  } else if (initialPassword.length >= 8) {
    const [firstName, ...rest] = name.split(/\s+/);
    await db.insert(users).values({
      email,
      passwordHash: hashPassword(initialPassword),
      firstName: firstName || name,
      lastName: rest.join(" "),
      role: "staff",
      status: "active",
      passwordChangedAt: new Date(),
    });
  }

  await log(actor.email, "Created Staff User", name, role);
  revalidatePath("/admin/staff");
}

export async function updateStaffStatusAction(formData: FormData) {
  const actor = await requireAdminActor("staff.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const next = String(formData.get("next") ?? "active");
  const rows = await db.select().from(staffUsers).where(eq(staffUsers.id, id)).limit(1);
  if (!rows[0]) return;
  if (rows[0].email === actor.email && next !== "active") {
    throw new Error("You cannot disable your own staff account.");
  }
  await db.update(staffUsers).set({ status: next }).where(eq(staffUsers.id, id));
  await db.update(users).set({ status: next }).where(and(eq(users.email, rows[0].email), eq(users.role, "staff")));
  await log(actor.email, "Updated Staff Status", rows[0].email, next);
  revalidatePath("/admin/staff");
}

export async function updateCustomerStatusAction(formData: FormData) {
  const actor = await requireAdminActor("customers.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const next = String(formData.get("next") ?? "active");
  // Prevent disabling admin/staff accounts from customer list
  await db.update(users).set({ status: next }).where(and(eq(users.id, id), eq(users.role, "customer")));
  await log(actor.email, "Updated Customer Status", `user #${id}`, next);
  revalidatePath("/admin/customers");
}

export async function updateEnquiryStatusAction(formData: FormData) {
  const actor = await requireAdminActor("orders.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const status = String(formData.get("status") ?? "open");
  await db.update(contactEnquiries).set({ status }).where(eq(contactEnquiries.id, id));
  await log(actor.email, "Updated Enquiry Status", `#${id}`, status);
  revalidatePath(`/admin/custom-orders/${id}`);
  revalidatePath("/admin/custom-orders");
}

export async function updateReviewAction(formData: FormData) {
  const actor = await requireAdminActor("reviews.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const status = String(formData.get("status") ?? "approved");
  const updated = await db.update(reviews).set({ status }).where(eq(reviews.id, id)).returning();
  if (updated[0]) {
    const productId = updated[0].productId;
    const agg = await db
      .select({
        ratingSum: sql<number>`coalesce(sum(${reviews.rating}), 0)::int`,
        reviewCount: sql<number>`count(*)::int`,
      })
      .from(reviews)
      .where(and(eq(reviews.productId, productId), eq(reviews.status, "approved")));
    await db
      .update(products)
      .set({
        ratingSum: Number(agg[0]?.ratingSum ?? 0),
        reviewCount: Number(agg[0]?.reviewCount ?? 0),
      })
      .where(eq(products.id, productId));
  }
  await log(actor.email, "Moderated Review", `#${id}`, status);
  revalidatePath("/admin/reviews");
}

export async function markNotificationsReadAction() {
  const actor = await requireAdminActor();
  await db.update(notifications).set({ isRead: true }).where(eq(notifications.isRead, false));
  await log(actor.email, "Cleared Notifications", "notifications", "Marked all as read");
  revalidatePath("/admin/notifications");
}

export async function retryWebhookAction(formData: FormData) {
  const actor = await requireAdminActor("system.edit");
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  const rows = await db.select().from(webhooks).where(eq(webhooks.id, id)).limit(1);
  if (!rows[0]) return;
  await db
    .update(webhooks)
    .set({ status: "healthy", failureCount: 0, lastReceivedAt: new Date() })
    .where(eq(webhooks.id, id));
  await log(actor.email, "Reset Webhook Status", rows[0].name, rows[0].endpoint);
  revalidatePath("/admin/system");
}
