import { NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { categories, products, productOptions, variants } from "@/db/schema";
import { requireStaff } from "@/lib/auth";
import { dollarsToCents, slugify } from "@/lib/format";

type Row = Record<string, string>;

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

/** RFC-4180 CSV parser supporting multiline quoted cells. */
function parseCsv(text: string): Row[] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const normalized = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && normalized[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((c) => c !== "")) records.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== "")) records.push(row);

  if (records.length < 2) return [];
  const headers = records[0].map((h) => h.toLowerCase());
  return records.slice(1).map((cells) => {
    const out: Row = {};
    headers.forEach((h, idx) => {
      out[h] = cells[idx] ?? "";
    });
    return out;
  });
}

function escapeHtml(input: string) {
  return input.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
}

function isValidNumber(val: string | undefined): boolean {
  if (!val) return true;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0;
}

export async function POST(request: Request) {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await request.formData();
  const file = form.get("file");
  const mode = String(form.get("mode") || "import");
  const dryRun = mode === "preview";

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File exceeds 10 MB limit." }, { status: 400 });
  }

  const text = await file.text();
  const rows = parseCsv(text);
  const cats = await db.select().from(categories);
  const catMap = new Map(cats.map((c) => [c.slug, c.id]));

  const valid: Row[] = [];
  const errors: { row: number; message: string }[] = [];
  let updated = 0;

  const seenSkus = new Set<string>();
  const seenSlugs = new Set<string>();

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const lineNo = index + 2;
    const title = row.title?.trim();
    const slug = slugify(row.handle || title || "");
    const priceNum = Number(row.price);

    if (!title) {
      errors.push({ row: lineNo, message: "Missing required field: title" });
    } else if (!row.price || !Number.isFinite(priceNum) || priceNum < 0) {
      errors.push({ row: lineNo, message: "Invalid or missing price" });
    } else if (!isValidNumber(row.compare_at) || !isValidNumber(row.cost) || !isValidNumber(row.weight_grams) || !isValidNumber(row.stock)) {
      errors.push({ row: lineNo, message: "Numeric field (compare_at, cost, weight_grams, or stock) must be >= 0" });
    } else if (!row.collection || !catMap.has(row.collection.trim())) {
      errors.push({ row: lineNo, message: `Unknown collection handle: ${row.collection || "(empty)"}` });
    } else if (row.sku && seenSkus.has(row.sku.trim())) {
      errors.push({ row: lineNo, message: `Duplicate SKU in file: ${row.sku}` });
    } else if (!slug || seenSlugs.has(slug)) {
      errors.push({ row: lineNo, message: `Duplicate or invalid handle/slug in file: ${slug || "(empty)"}` });
    } else if ((row.image_url || row.image_1) && !/^https?:\/\//.test((row.image_url || row.image_1).trim())) {
      errors.push({ row: lineNo, message: "Invalid image URL — must start with http(s)://" });
    } else {
      if (row.sku) seenSkus.add(row.sku.trim());
      seenSlugs.add(slug);
      valid.push(row);
    }
  }

  let imported = 0;
  if (!dryRun && valid.length) {
    const skus = Array.from(new Set(valid.map((r) => r.sku?.trim()).filter((s): s is string => Boolean(s))));
    const slugs = Array.from(new Set(valid.map((r) => slugify(r.handle || r.title.trim()))));

    const [skuMatches, slugMatches] = await Promise.all([
      skus.length ? db.select({ id: products.id, sku: products.sku }).from(products).where(inArray(products.sku, skus)) : [],
      slugs.length ? db.select({ id: products.id, slug: products.slug }).from(products).where(inArray(products.slug, slugs)) : [],
    ]);
    const idBySku = new Map(skuMatches.map((m) => [m.sku, m.id]));
    const idBySlug = new Map(slugMatches.map((m) => [m.slug, m.id]));

    await db.transaction(async (tx) => {
      for (let idx = 0; idx < valid.length; idx += 1) {
        const row = valid[idx];
        const title = row.title.trim();
        const slug = slugify(row.handle || title);
        const priceCents = dollarsToCents(row.price);
        const sku = row.sku?.trim() || `${slug.toUpperCase().slice(0, 12)}-IMP`;
        const imgUrl = (row.image_url || row.image_1 || "").trim();
        const existingId = (row.sku?.trim() ? idBySku.get(sku) : undefined) ?? idBySlug.get(slug);

        const payload = {
          slug,
          title,
          brand: row.vendor || "SJ Golf",
          shortDescription: row.seo_description || "",
          description: row.seo_description || "",
          categoryId: catMap.get(row.collection.trim())!,
          productType: row.product_type || "",
          priceCents,
          compareAtCents: row.compare_at ? dollarsToCents(row.compare_at) : null,
          costCents: row.cost ? dollarsToCents(row.cost) : 0,
          sku,
          barcode: row.barcode || "",
          tags: (row.tags || "").split(",").map((t) => t.trim()).filter(Boolean),
          images: imgUrl ? [{ url: imgUrl, alt: title }] : [],
          weightGrams: Math.max(0, Math.round(Number(row.weight_grams || 0) || 0)),
          isActive: (row.status || "active") === "active",
          seoTitle: row.seo_title || title,
          seoDescription: row.seo_description || "",
          updatedAt: new Date(),
        };

        let productId: number;
        if (existingId) {
          await tx.update(products).set(payload).where(eq(products.id, existingId));
          productId = existingId;
          updated += 1;
        } else {
          const inserted = await tx.insert(products).values(payload).returning({ id: products.id });
          productId = inserted[0].id;
          imported += 1;
        }

        const optionDefs: { name: string; values: string[] }[] = [];
        if (row.hand) optionDefs.push({ name: "Hand", values: row.hand.split("|").map((v) => v.trim()).filter(Boolean) });
        if (row.flex) optionDefs.push({ name: "Flex", values: row.flex.split("|").map((v) => v.trim()).filter(Boolean) });
        if (row.size) optionDefs.push({ name: "Size", values: row.size.split("|").map((v) => v.trim()).filter(Boolean) });

        await tx.delete(variants).where(eq(variants.productId, productId));
        await tx.delete(productOptions).where(eq(productOptions.productId, productId));

        const stockVal = Math.max(0, Math.round(Number(row.stock || 0) || 0));
        if (optionDefs.length) {
          await tx.insert(productOptions).values(optionDefs.map((o, i) => ({ productId, name: o.name, values: o.values, position: i })));
          const combos = optionDefs.reduce<Record<string, string>[]>(
            (acc, o) => acc.flatMap((prev) => o.values.map((v) => ({ ...prev, [o.name]: v }))),
            [{}],
          );
          await tx.insert(variants).values(
            combos.map((combo, i) => ({
              productId,
              title: Object.values(combo).join(" / ") || "Standard",
              sku: `${payload.sku}-${i + 1}`,
              priceCents,
              compareAtCents: payload.compareAtCents,
              costCents: payload.costCents,
              options: combo,
              inventoryQty: stockVal,
              weightGrams: payload.weightGrams,
              imageUrl: imgUrl,
              position: i,
            })),
          );
        } else {
          await tx.insert(variants).values({
            productId,
            title: "Standard",
            sku: `${payload.sku}-1`,
            priceCents,
            compareAtCents: payload.compareAtCents,
            costCents: payload.costCents,
            options: {},
            inventoryQty: stockVal,
            weightGrams: payload.weightGrams,
            imageUrl: imgUrl,
          });
        }
      }
    });
  }

  const errorCsv = errors.length
    ? ["row,problem", ...errors.map((e) => `${e.row},"${e.message.replace(/"/g, '""')}"`)].join("\n")
    : "";
  const errorDataUrl = errorCsv ? `data:text/csv;charset=utf-8,${encodeURIComponent(errorCsv)}` : "";

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Import report</title>
  <style>body{font-family:ui-sans-serif,system-ui,sans-serif;background:#f6f7f6;margin:0;padding:2rem}
  .card{max-width:52rem;margin:0 auto;background:#fff;border:1px solid #e2e6e2;border-radius:4px;padding:2rem}
  h1{font-size:1.4rem;margin:0 0 .25rem}p.sub{color:#3f4742;margin:0 0 1.5rem;font-size:.9rem}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:1rem;margin-bottom:1.5rem}
  .stat{border:1px solid #e2e6e2;border-radius:4px;padding:1rem}.stat span{display:block;font-size:.65rem;text-transform:uppercase;letter-spacing:.14em;color:#3f4742}
  .stat b{font-size:1.4rem}.ok{color:#14392c}.bad{color:#b91c1c}
  table{width:100%;border-collapse:collapse;font-size:.85rem}th,td{text-align:left;padding:.5rem;border-bottom:1px solid #eef1ee}
  a{color:#14392c}</style></head><body><div class="card">
  <h1>${dryRun ? "Validation preview" : "Import complete"}</h1><p class="sub">${escapeHtml(file.name)}</p>
  <div class="grid">
    <div class="stat"><span>Rows processed</span><b>${rows.length}</b></div>
    <div class="stat"><span>${dryRun ? "Valid rows" : "Imported"}</span><b class="ok">${dryRun ? valid.length : imported}</b></div>
    <div class="stat"><span>Updated</span><b class="ok">${updated}</b></div>
    <div class="stat"><span>Failed</span><b class="${errors.length ? "bad" : "ok"}">${errors.length}</b></div>
  </div>
  ${errors.length ? `<p style="margin-bottom:1rem"><a href="${errorDataUrl}" download="import-errors.csv">Download error report (CSV)</a></p><table><thead><tr><th>CSV row</th><th>Problem</th></tr></thead><tbody>
    ${errors.map((e) => `<tr><td>${e.row}</td><td>${escapeHtml(e.message)}</td></tr>`).join("")}
  </tbody></table>` : "<p class=\"sub\">All rows passed validation.</p>"}
  <p style="margin-top:1.5rem"><a href="/admin/import">← Back to import</a> · <a href="/admin/products">View products</a></p>
  </div></body></html>`;

  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
