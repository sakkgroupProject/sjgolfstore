import { NextResponse } from "next/server";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  categories,
  newsletterSubscribers,
  orders,
  productOptions,
  products,
  users,
  variants,
} from "@/db/schema";
import { requireStaff } from "@/lib/auth";

function csvEscape(value: unknown): string {
  let str = value === null || value === undefined ? "" : String(value);
  // Prevent CSV spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(","));
  }
  return lines.join("\n");
}

export async function GET(request: Request) {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type") ?? "products";

  let rows: Record<string, unknown>[] = [];
  let filename = "export.csv";

  if (type === "orders") {
    const data = await db.select().from(orders).orderBy(desc(orders.id)).limit(5000);
    rows = data.map((o) => ({
      order_number: o.orderNumber,
      date: o.createdAt?.toISOString?.() ?? "",
      email: o.email,
      customer: `${o.firstName} ${o.lastName}`,
      city: o.city,
      state: o.state,
      postal_code: o.postalCode,
      subtotal: (o.subtotalCents / 100).toFixed(2),
      discount: (o.discountCents / 100).toFixed(2),
      shipping: (o.shippingCents / 100).toFixed(2),
      tax: (o.taxCents / 100).toFixed(2),
      total: (o.totalCents / 100).toFixed(2),
      payment_status: o.paymentStatus,
      fulfillment_status: o.fulfillmentStatus,
      carrier: o.carrier,
      tracking: o.trackingNumber,
    }));
    filename = "sj-orders.csv";
  } else if (type === "inventory") {
    const data = await db
      .select({ product: products, variant: variants })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .limit(5000);
    rows = data.map(({ product, variant }) => ({
      product: product.title,
      variant: variant.title,
      sku: variant.sku,
      barcode: variant.barcode,
      stock: variant.inventoryQty,
      price: (variant.priceCents / 100).toFixed(2),
      cost: (variant.costCents / 100).toFixed(2),
      status: variant.inventoryQty === 0 ? "out_of_stock" : variant.inventoryQty <= 5 ? "low_stock" : "in_stock",
    }));
    filename = "sj-inventory.csv";
  } else if (type === "newsletter") {
    const subs = await db.select().from(newsletterSubscribers).orderBy(desc(newsletterSubscribers.id)).limit(5000);
    rows = subs.map((s) => ({
      email: s.email,
      status: s.status,
      source: s.source,
      subscribed_at: s.createdAt?.toISOString?.() ?? "",
    }));
    filename = "sj-newsletter.csv";
  } else if (type === "customers") {
    const customerRows = await db
      .select()
      .from(users)
      .where(eq(users.role, "customer"))
      .orderBy(desc(users.id))
      .limit(5000);
    rows = customerRows.map((c) => ({
      email: c.email,
      first_name: c.firstName,
      last_name: c.lastName,
      phone: c.phone,
      status: c.status,
      accepts_marketing: c.acceptsMarketing ? "yes" : "no",
      created_at: c.createdAt?.toISOString?.() ?? "",
    }));
    filename = "sj-customers.csv";
  } else {
    const [data, cats, optRows, varRows] = await Promise.all([
      db.select().from(products).orderBy(asc(products.id)).limit(5000),
      db.select().from(categories),
      db.select().from(productOptions),
      db.select().from(variants),
    ]);
    const catMap = new Map(cats.map((c) => [c.id, c.slug]));
    const optsByProduct = new Map<number, typeof optRows>();
    for (const o of optRows) {
      const list = optsByProduct.get(o.productId);
      if (list) list.push(o);
      else optsByProduct.set(o.productId, [o]);
    }
    const varsByProduct = new Map<number, typeof varRows>();
    for (const v of varRows) {
      const list = varsByProduct.get(v.productId);
      if (list) list.push(v);
      else varsByProduct.set(v.productId, [v]);
    }
    rows = data.map((p) => {
      const pOpts = optsByProduct.get(p.id) ?? [];
      const pVars = varsByProduct.get(p.id) ?? [];
      const optVal = (name: string) =>
        pOpts.find((o) => o.name.toLowerCase() === name)?.values.join("|") ?? "";
      const totalStock = pVars.reduce((s, v) => s + v.inventoryQty, 0);
      return {
        title: p.title,
        handle: p.slug,
        vendor: p.brand,
        collection: catMap.get(p.categoryId) ?? "",
        product_type: p.productType,
        sku: p.sku,
        barcode: p.barcode,
        price: (p.priceCents / 100).toFixed(2),
        compare_at: p.compareAtCents ? (p.compareAtCents / 100).toFixed(2) : "",
        cost: (p.costCents / 100).toFixed(2),
        tags: p.tags.join(", "),
        weight_grams: p.weightGrams,
        status: p.isActive ? "active" : "draft",
        seo_title: p.seoTitle,
        seo_description: p.seoDescription,
        image_url: p.images?.[0]?.url ?? "",
        hand: optVal("hand"),
        flex: optVal("flex"),
        size: optVal("size"),
        stock: totalStock,
      };
    });
    filename = "sj-products.csv";
  }

  return new NextResponse(toCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
    },
  });
}
