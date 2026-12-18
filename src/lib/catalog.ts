import { cache } from "react";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  categories,
  productOptions,
  products,
  searchSynonyms,
  variants,
  type Category,
  type Product,
} from "@/db/schema";
import { PER_PAGE, SORT_OPTIONS } from "@/lib/sort-options";

export { SORT_OPTIONS, PER_PAGE };

export type ProductCardData = {
  id: number;
  slug: string;
  title: string;
  brand: string;
  shortDescription: string;
  productType: string;
  categorySlug: string;
  categoryName: string;
  priceCents: number;
  compareAtCents: number | null;
  imageUrl: string;
  hoverImageUrl: string;
  rating: number;
  reviewCount: number;
  inStock: boolean;
  totalInventory: number;
  tags: string[];
  variantSummary: string;
  unitsSold: number;
  createdAt: Date;
  isFeatured: boolean;
};

export type ProductFilters = {
  category?: string;
  brands?: string[];
  hands?: string[];
  flexes?: string[];
  sizes?: string[];
  tags?: string[];
  priceMin?: number;
  priceMax?: number;
  inStock?: boolean;
  onSale?: boolean;
  q?: string;
  sort?: string;
  page?: number;
  perPage?: number;
};

export const getCategories = cache(async (): Promise<Category[]> => {
  return db.select().from(categories).where(eq(categories.isActive, true)).orderBy(asc(categories.sortOrder));
});

export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  const rows = await db
    .select()
    .from(categories)
    .where(and(eq(categories.slug, slug), eq(categories.isActive, true)))
    .limit(1);
  return rows[0] ?? null;
}

async function attachVariants(rows: { product: Product; category: Category | null }[]): Promise<ProductCardData[]> {
  const ids = rows.map((r) => r.product.id);
  const [allVariants, allOptions] = ids.length
    ? await Promise.all([
        db.select().from(variants).where(inArray(variants.productId, ids)).orderBy(asc(variants.position)),
        db.select().from(productOptions).where(inArray(productOptions.productId, ids)),
      ])
    : [[], []];

  const variantsByProduct = new Map<number, typeof allVariants>();
  for (const v of allVariants) {
    const list = variantsByProduct.get(v.productId);
    if (list) list.push(v);
    else variantsByProduct.set(v.productId, [v]);
  }
  const optionsByProduct = new Map<number, typeof allOptions>();
  for (const o of allOptions) {
    const list = optionsByProduct.get(o.productId);
    if (list) list.push(o);
    else optionsByProduct.set(o.productId, [o]);
  }

  return rows.map(({ product, category }) => {
    const pv = variantsByProduct.get(product.id) ?? [];
    const priceCents = pv.length ? Math.min(...pv.map((v) => v.priceCents)) : product.priceCents;
    const compareCandidates = pv.map((v) => v.compareAtCents).filter((c): c is number => typeof c === "number");
    const compareAtCents = compareCandidates.length ? Math.max(...compareCandidates) : product.compareAtCents;
    const totalInventory = pv.reduce((s, v) => s + v.inventoryQty, 0);
    const anyBackorder = pv.some((v) => v.allowBackorder);
    const opts = optionsByProduct.get(product.id) ?? [];
    const variantSummary = opts.map((o) => o.name).join(" · ");
    const rating = product.reviewCount ? Math.round((product.ratingSum / product.reviewCount) * 10) / 10 : 0;
    return {
      id: product.id,
      slug: product.slug,
      title: product.title,
      brand: product.brand,
      shortDescription: product.shortDescription,
      productType: product.productType,
      categorySlug: category?.slug ?? "",
      categoryName: category?.name ?? "",
      priceCents,
      compareAtCents: compareAtCents && compareAtCents > priceCents ? compareAtCents : null,
      imageUrl: product.images?.[0]?.url ?? "",
      hoverImageUrl: product.images?.[1]?.url ?? "",
      rating,
      reviewCount: product.reviewCount,
      inStock: pv.length ? totalInventory > 0 || anyBackorder : true,
      totalInventory,
      tags: product.tags,
      variantSummary,
      unitsSold: product.unitsSold,
      createdAt: product.createdAt,
      isFeatured: product.isFeatured,
    };
  });
}

const getSearchSynonyms = cache(async () => db.select().from(searchSynonyms));

async function expandSearchTerms(rawQuery: string): Promise<string[]> {
  const cleaned = rawQuery.trim();
  if (!cleaned) return [];
  const lower = cleaned.toLowerCase();
  const terms = new Set<string>([cleaned]);

  try {
    const synonymRows = await getSearchSynonyms();
    for (const row of synonymRows) {
      const termLower = row.term.toLowerCase();
      const synsLower = (row.synonyms ?? []).map((s) => s.toLowerCase());
      if (lower.includes(termLower) || synsLower.some((s) => lower.includes(s))) {
        terms.add(row.term);
        for (const s of row.synonyms ?? []) terms.add(s);
      }
    }
  } catch {
    // Non-fatal if synonym table is unavailable
  }

  return Array.from(terms).slice(0, 6);
}

function optionFilterCondition(optionName: string, values: string[]): SQL {
  const valueList = sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );
  return sql`EXISTS (
    SELECT 1 FROM product_options po
    WHERE po.product_id = ${products.id}
      AND lower(po.name) = ${optionName.toLowerCase()}
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(po.values) AS val
        WHERE val IN (${valueList})
      )
  )`;
}

export async function listProducts(filters: ProductFilters): Promise<{
  items: ProductCardData[];
  total: number;
  page: number;
  perPage: number;
}> {
  const conditions: SQL[] = [eq(products.isActive, true)];
  const effectivePriceSql = sql<number>`COALESCE((SELECT MIN(v.price_cents) FROM variants v WHERE v.product_id = ${products.id}), ${products.priceCents})`;

  if (filters.category) {
    const cat = await getCategoryBySlug(filters.category);
    conditions.push(eq(products.categoryId, cat?.id ?? -1));
  }
  if (filters.brands?.length) conditions.push(inArray(products.brand, filters.brands));
  if (filters.tags?.length) {
    const cleanTags = filters.tags.map((t) => t.trim()).filter(Boolean);
    if (cleanTags.length) {
      const tagLiterals = sql.join(
        cleanTags.map((t) => sql`${t}`),
        sql`, `,
      );
      conditions.push(sql`${products.tags} && ARRAY[${tagLiterals}]::text[]`);
    }
  }
  if (filters.priceMin !== undefined && Number.isFinite(filters.priceMin) && filters.priceMin >= 0) {
    conditions.push(sql`${effectivePriceSql} >= ${Math.round(filters.priceMin)}`);
  }
  if (filters.priceMax !== undefined && Number.isFinite(filters.priceMax) && filters.priceMax >= 0) {
    conditions.push(sql`${effectivePriceSql} <= ${Math.round(filters.priceMax)}`);
  }
  if (filters.onSale) {
    conditions.push(
      sql`(EXISTS (SELECT 1 FROM variants v WHERE v.product_id = ${products.id} AND v.compare_at_cents IS NOT NULL AND v.compare_at_cents > v.price_cents) OR (${products.compareAtCents} IS NOT NULL AND ${products.compareAtCents} > ${effectivePriceSql}))`,
    );
  }
  if (filters.hands?.length) conditions.push(optionFilterCondition("hand", filters.hands));
  if (filters.flexes?.length) conditions.push(optionFilterCondition("flex", filters.flexes));
  if (filters.sizes?.length) conditions.push(optionFilterCondition("size", filters.sizes));
  if (filters.inStock) {
    conditions.push(
      sql`(EXISTS (SELECT 1 FROM variants v WHERE v.product_id = ${products.id} AND (v.inventory_qty > 0 OR v.allow_backorder = true)) OR NOT EXISTS (SELECT 1 FROM variants v WHERE v.product_id = ${products.id}))`,
    );
  }
  if (filters.q) {
    const searchTerms = await expandSearchTerms(filters.q);
    const termClauses = searchTerms
      .map((t) => {
        const pattern = `%${t}%`;
        return or(
          ilike(products.title, pattern),
          ilike(products.brand, pattern),
          ilike(products.productType, pattern),
          ilike(products.shortDescription, pattern),
          ilike(products.description, pattern),
          sql`array_to_string(${products.tags}, ' ') ilike ${pattern}`,
        );
      })
      .filter((c): c is SQL => Boolean(c));
    if (termClauses.length) {
      const combined = or(...termClauses);
      if (combined) conditions.push(combined);
    }
  }

  const rawPage = Number(filters.page ?? 1);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const rawPerPage = Number(filters.perPage ?? PER_PAGE);
  const perPage = Number.isFinite(rawPerPage) && rawPerPage >= 1 ? Math.min(Math.floor(rawPerPage), 48) : PER_PAGE;
  const offset = (page - 1) * perPage;

  const where = and(...conditions);
  const orderCol =
    filters.sort === "price-asc"
      ? asc(effectivePriceSql)
      : filters.sort === "price-desc"
        ? desc(effectivePriceSql)
        : filters.sort === "newest"
          ? desc(products.createdAt)
          : filters.sort === "best-selling"
            ? desc(products.unitsSold)
            : desc(products.isFeatured);

  const [countRows, rows] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(products).where(where),
    db
      .select({ product: products, category: categories })
      .from(products)
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .where(where)
      .orderBy(orderCol, desc(products.id))
      .limit(perPage)
      .offset(offset),
  ]);

  const total = Number(countRows[0]?.count ?? 0);
  const items = await attachVariants(rows);

  return { items, total, page, perPage };
}

export async function getFacets(categorySlug?: string) {
  const catCondition: SQL[] = [eq(products.isActive, true)];
  if (categorySlug) {
    const cat = await getCategoryBySlug(categorySlug);
    catCondition.push(eq(products.categoryId, cat?.id ?? -1));
  }
  const rows = await db
    .select({ brand: products.brand, tags: products.tags, priceCents: products.priceCents })
    .from(products)
    .where(and(...catCondition));

  const brandSet = new Set<string>();
  const tagSet = new Set<string>();
  let maxPrice = 0;
  for (const row of rows) {
    if (row.brand) brandSet.add(row.brand);
    row.tags?.forEach((t) => tagSet.add(t));
    maxPrice = Math.max(maxPrice, row.priceCents);
  }

  const hands = new Set<string>();
  const flexes = new Set<string>();
  const sizes = new Set<string>();
  const optionRows = await db
    .select({ productId: productOptions.productId, name: productOptions.name, values: productOptions.values })
    .from(productOptions)
    .innerJoin(products, eq(products.id, productOptions.productId))
    .where(and(...catCondition));

  for (const opt of optionRows) {
    if (opt.name.toLowerCase() === "hand") opt.values.forEach((v) => hands.add(v));
    if (opt.name.toLowerCase() === "flex") opt.values.forEach((v) => flexes.add(v));
    if (opt.name.toLowerCase() === "size") opt.values.forEach((v) => sizes.add(v));
  }

  return {
    brands: Array.from(brandSet).sort(),
    tags: Array.from(tagSet).sort(),
    hands: Array.from(hands),
    flexes: Array.from(flexes),
    sizes: Array.from(sizes),
    maxPrice: Math.ceil(maxPrice / 100) * 100 || 1000,
  };
}

export async function getProductBySlug(slug: string) {
  const rows = await db
    .select({ product: products, category: categories })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(and(eq(products.slug, slug), eq(products.isActive, true)))
    .limit(1);
  if (!rows[0]) return null;
  const [opts, vars] = await Promise.all([
    db.select().from(productOptions).where(eq(productOptions.productId, rows[0].product.id)).orderBy(asc(productOptions.position)),
    db.select().from(variants).where(eq(variants.productId, rows[0].product.id)).orderBy(asc(variants.position)),
  ]);
  return {
    product: rows[0].product,
    category: rows[0].category,
    options: opts,
    variants: vars,
  };
}

export async function getRelatedProducts(categoryId: number, excludeId: number, limit = 4) {
  const rows = await db
    .select({ product: products, category: categories })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(and(eq(products.categoryId, categoryId), eq(products.isActive, true), sql`${products.id} <> ${excludeId}`))
    .limit(limit);
  return attachVariants(rows);
}

export async function searchSuggestions(term: string) {
  if (!term.trim()) return { products: [], categories: [] };
  const t = `%${term.trim()}%`;
  const productRows = await db
    .select({ product: products, category: categories })
    .from(products)
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(
      and(
        eq(products.isActive, true),
        or(
          ilike(products.title, t),
          ilike(products.brand, t),
          ilike(products.productType, t),
          sql`array_to_string(${products.tags}, ' ') ilike ${t}`,
        ),
      ),
    )
    .limit(6);
  const categoryRows = await db
    .select()
    .from(categories)
    .where(and(eq(categories.isActive, true), or(ilike(categories.name, t), ilike(categories.description, t))))
    .limit(4);
  return {
    products: await attachVariants(productRows),
    categories: categoryRows,
  };
}
