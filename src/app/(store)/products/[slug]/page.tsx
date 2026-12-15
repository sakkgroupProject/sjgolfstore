import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { reviews, settings } from "@/db/schema";
import { getProductBySlug, getRelatedProducts } from "@/lib/catalog";
import { normalizeOptionValues, normalizeVariantOptions } from "@/lib/variant-options";
import { Accordion, ProductGallery, ProductPurchase, ProductReviewForm } from "@/components/store/product-detail";
import { ProductCard, Stars } from "@/components/store/product-card";
import { ProductVideo } from "@/components/store/product-video";
import { formatDate, formatMoney } from "@/lib/format";
import { RotateCcw, ShieldCheck, Truck, Wrench } from "lucide-react";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const data = await getProductBySlug(slug);
  if (!data) return { title: "Product not found" };
  const image = data.product.images?.[0]?.url;
  return {
    title: data.product.seoTitle || data.product.title,
    description: data.product.seoDescription || data.product.shortDescription,
    alternates: { canonical: `/products/${data.product.slug}` },
    openGraph: {
      title: data.product.title,
      description: data.product.shortDescription,
      images: image ? [image] : undefined,
      type: "website",
    },
  };
}

export default async function ProductPage({ params }: Params) {
  const { slug } = await params;
  const data = await getProductBySlug(slug);
  if (!data) notFound();
  const { product, category, options, variants } = data;

  const [related, approvedReviews, settingRows] = await Promise.all([
    getRelatedProducts(product.categoryId, product.id, 4),
    db
      .select()
      .from(reviews)
      .where(and(eq(reviews.productId, product.id), eq(reviews.status, "approved")))
      .orderBy(desc(reviews.id))
      .limit(20),
    db.select().from(settings),
  ]);

  const settingMap = Object.fromEntries(settingRows.map((s) => [s.key, s.value]));
  const storeEmail = settingMap.store_email || "support@sjgolfstore.com";
  const freeShipCents = Number(settingMap.free_shipping_threshold) || 10000;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sjgolfstore.com";

  const minVariantPrice = variants.length
    ? Math.min(...variants.map((v) => v.priceCents))
    : product.priceCents;
  const compareCandidates = variants
    .map((v) => v.compareAtCents)
    .filter((c): c is number => typeof c === "number");
  const maxCompareAt = compareCandidates.length ? Math.max(...compareCandidates) : product.compareAtCents;
  const onSale = Boolean(maxCompareAt && maxCompareAt > minVariantPrice);

  const rating = product.reviewCount ? Math.round((product.ratingSum / product.reviewCount) * 10) / 10 : 0;
  const totalStock = variants.reduce((s, v) => s + v.inventoryQty, 0);
  const anyBackorder = variants.some((v) => v.allowBackorder);
  const optionDefinitions = options.map((option) => ({
    name: option.name,
    values: normalizeOptionValues(option.values),
  }));

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    image: product.images.map((i) => i.url),
    description: product.shortDescription || product.description,
    sku: product.sku,
    brand: { "@type": "Brand", name: product.brand },
    offers: {
      "@type": "Offer",
      priceCurrency: "USD",
      price: (minVariantPrice / 100).toFixed(2),
      availability:
        totalStock > 0 || anyBackorder
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
      url: `${siteUrl}/products/${product.slug}`,
    },
    ...(product.reviewCount
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: rating,
            reviewCount: product.reviewCount,
          },
        }
      : {}),
  };

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: siteUrl },
      { "@type": "ListItem", position: 2, name: category?.name ?? "Shop", item: `${siteUrl}/${category?.slug ?? "shop"}` },
      { "@type": "ListItem", position: 3, name: product.title, item: `${siteUrl}/products/${product.slug}` },
    ],
  };

  const productImages = (product.images ?? [])
    .map((img, i) => ({
      url: (img.url || "").trim(),
      alt: img.alt || `${product.title} — view ${i + 1}`,
    }))
    .filter((img) => Boolean(img.url));

  const seenProdUrls = new Set<string>();
  const uniqueProductImages = productImages.filter((img) => {
    if (seenProdUrls.has(img.url)) return false;
    seenProdUrls.add(img.url);
    return true;
  });

  const firstAvailable = variants.find((v) => v.inventoryQty > 0 || v.allowBackorder) ?? variants[0];

  let initialGalleryImages: { url: string; alt: string }[] = [];
  if (uniqueProductImages.length > 0) {
    initialGalleryImages = uniqueProductImages;
  } else if (firstAvailable?.variantImages && firstAvailable.variantImages.length > 0) {
    initialGalleryImages = firstAvailable.variantImages.map((url, i) => ({
      url,
      alt: `${product.title} — view ${i + 1}`,
    }));
  } else if (firstAvailable?.imageUrl) {
    initialGalleryImages = [{ url: firstAvailable.imageUrl.trim(), alt: product.title }];
  }

  const resolvedVideo =
    product.videoUrl ||
    (product.slug.toLowerCase().includes("kick-back") ||
    product.title.toLowerCase().includes("kickback") ||
    product.title.toLowerCase().includes("kick back")
      ? "/pasadagolfkickback.mp4"
      : "");

  const customQuoteUrl = `/custom-orders?type=${encodeURIComponent(category?.name ?? "")}&model=${encodeURIComponent(product.title)}&image=${encodeURIComponent(initialGalleryImages[0]?.url ?? "")}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />

      <div className="wrap pt-6">
        <nav className="flex flex-wrap items-center gap-2 text-[0.7rem] uppercase tracking-[0.14em] text-ink-soft">
          <Link href="/" className="hover:text-ink">Home</Link>
          <span className="text-moss">/</span>
          <Link href={`/${category?.slug ?? "shop"}`} className="hover:text-ink">{category?.name ?? "Shop"}</Link>
          {product.productType ? (
            <>
              <span className="text-moss">/</span>
              <span>{product.productType}</span>
            </>
          ) : null}
          <span className="text-moss">/</span>
          <span className="text-ink">{product.title}</span>
        </nav>
      </div>

      <div className="wrap grid gap-10 pb-24 pt-8 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pb-20">
        <div>
          <ProductGallery images={initialGalleryImages} title={product.title} />

          {resolvedVideo ? (
            <div className="mt-8 relative aspect-video w-full overflow-hidden rounded-sm bg-black/5">
              <ProductVideo src={resolvedVideo} />
            </div>
          ) : null}
        </div>

        <div className="lg:sticky lg:top-28 lg:self-start">
          <p className="text-[0.68rem] font-semibold uppercase tracking-[0.2em] text-moss">{product.brand}</p>
          <h1 className="mt-2 text-3xl leading-tight md:text-[2.5rem]">{product.title}</h1>
          {product.reviewCount ? (
            <a href="#reviews" className="mt-3 inline-flex items-center gap-2 hover:opacity-80">
              <Stars rating={rating} size={14} />
              <span className="text-xs text-ink-soft">
                {rating} · {product.reviewCount} review{product.reviewCount === 1 ? "" : "s"}
              </span>
            </a>
          ) : null}
          <p className="mt-4 text-[0.95rem] leading-relaxed text-ink-soft">{product.shortDescription}</p>

          <div className="mt-7 border-t border-line pt-7">
            <ProductPurchase
              productId={product.id}
              title={product.title}
              options={optionDefinitions}
              variants={variants.map((v) => ({
                id: v.id,
                title: v.title,
                sku: v.sku,
                priceCents: v.priceCents,
                compareAtCents: v.compareAtCents,
                options: normalizeVariantOptions(v.options, v.title, optionDefinitions),
                inventoryQty: v.inventoryQty,
                allowBackorder: v.allowBackorder,
                imageUrl: v.imageUrl,
                variantImages: v.variantImages ?? [],
              }))}
              basePriceCents={minVariantPrice}
              baseCompareAtCents={maxCompareAt}
            />
          </div>

          <div className="mt-8 grid gap-3 border-t border-line pt-6 text-xs text-ink-soft sm:grid-cols-2">
            <p className="flex items-center gap-2"><Truck size={16} aria-hidden="true" /> Free U.S. shipping over {formatMoney(freeShipCents)}</p>
            <p className="flex items-center gap-2"><RotateCcw size={16} aria-hidden="true" /> 30-day returns on unused gear</p>
            <p className="flex items-center gap-2"><ShieldCheck size={16} aria-hidden="true" /> Authorized dealer warranty</p>
            <p className="flex items-center gap-2"><Wrench size={16} aria-hidden="true" /> Free expert fitting advice</p>
          </div>

          <div className="mt-8 border border-forest/25 bg-forest/5 p-5 text-center">
            <h3 className="text-sm font-semibold text-forest mb-2">Need this customized for a club or event?</h3>
            <p className="text-xs text-ink-soft mb-4">We offer premium logo customization for bulk orders.</p>
            <Link href={customQuoteUrl} className="btn btn-dark w-full text-sm py-2.5">
              Request Custom Quote
            </Link>
          </div>
        </div>
      </div>

      <section className="border-t border-line bg-paper py-14">
        <div className="wrap grid gap-12 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <h2 className="text-2xl">Product details</h2>
            <p className="mt-4 whitespace-pre-line text-[0.95rem] leading-relaxed text-ink-soft">{product.description}</p>

            {(product.specs?.length || product.sku || product.weightGrams > 0) ? (
              <div className="mt-8">
                <h3 className="label mb-3">Specifications</h3>
                <dl className="divide-y divide-line border-y border-line">
                  {(product.specs ?? []).map((s) => (
                    <div key={s.label} className="flex justify-between gap-6 py-3 text-sm">
                      <dt className="text-ink-soft">{s.label}</dt>
                      <dd className="text-right font-medium">{s.value}</dd>
                    </div>
                  ))}
                  {product.sku ? (
                    <div className="flex justify-between gap-6 py-3 text-sm">
                      <dt className="text-ink-soft">SKU</dt>
                      <dd className="text-right font-medium">{product.sku}</dd>
                    </div>
                  ) : null}
                  {product.weightGrams > 0 ? (
                    <div className="flex justify-between gap-6 py-3 text-sm">
                      <dt className="text-ink-soft">Weight</dt>
                      <dd className="text-right font-medium">{(product.weightGrams / 1000).toFixed(2)} kg</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            ) : null}
          </div>

          <div>
            <h2 className="text-2xl">Shipping &amp; returns</h2>
            <div className="mt-5">
              <Accordion
                items={[
                  {
                    title: "Shipping information",
                    content: (
                      <div className="space-y-2">
                        <p>Standard shipping $9.99 — free on orders over {formatMoney(freeShipCents)}. Delivered in 3–7 business days.</p>
                        <p>Express and overnight shipping rates are calculated at checkout.</p>
                        <p>Oversized items such as bags, nets and travel covers may ship in a separate carton.</p>
                      </div>
                    ),
                  },
                  {
                    title: "Returns information",
                    content: (
                      <div className="space-y-2">
                        <p>Return unused equipment within 30 days for a full refund.</p>
                        <p>Custom-built or fitted clubs are final sale unless defective.</p>
                        <p>Email {storeEmail} with your order number to start a return.</p>
                      </div>
                    ),
                  },
                  {
                    title: "Warranty",
                    content: (
                      <p>
                        Every product is sourced through authorized channels and carries the full manufacturer warranty.
                        We handle warranty claims on your behalf.
                      </p>
                    ),
                  },
                ]}
              />
            </div>

            {onSale ? (
              <div className="mt-8 border border-forest/25 bg-white p-5">
                <p className="label">Current offer</p>
                <p className="mt-2 text-sm text-ink-soft">
                  Now from {formatMoney(minVariantPrice)} — down from {formatMoney(maxCompareAt!)}. Limited to stock on hand.
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section id="reviews" className="border-t border-line bg-white py-14">
        <div className="wrap grid gap-12 lg:grid-cols-[1.3fr_1fr]">
          <div>
            <h2 className="text-2xl">Customer reviews</h2>
            {approvedReviews.length ? (
              <ul className="mt-6 divide-y divide-line border-t border-line">
                {approvedReviews.map((r) => (
                  <li key={r.id} className="py-5">
                    <div className="flex items-center justify-between gap-4">
                      <Stars rating={r.rating} size={13} />
                      <span className="text-xs text-ink-soft">{formatDate(r.createdAt)}</span>
                    </div>
                    {r.title ? <p className="mt-2 text-sm font-semibold">{r.title}</p> : null}
                    <p className="mt-1 text-sm leading-relaxed text-ink-soft">{r.body}</p>
                    <p className="mt-2 text-xs font-medium text-ink">{r.customerName}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm text-ink-soft">No reviews yet. Be the first to review {product.title}.</p>
            )}
          </div>
          <div className="card p-6 self-start">
            <h3 className="text-lg font-medium">Write a review</h3>
            <p className="mt-1 text-xs text-ink-soft">Reviews are published after quick moderation.</p>
            <div className="mt-4">
              <ProductReviewForm productId={product.id} />
            </div>
          </div>
        </div>
      </section>

      {related.length ? (
        <section className="wrap border-t border-line py-16">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 className="text-2xl md:text-3xl">You may also like</h2>
            <Link href={`/${category?.slug ?? "shop"}`} className="text-xs font-semibold uppercase tracking-[0.18em] text-forest">
              View collection →
            </Link>
          </div>
          <div className="mt-9 grid grid-cols-2 gap-x-4 gap-y-10 sm:grid-cols-2 sm:gap-x-6 lg:grid-cols-3 xl:grid-cols-4 lg:gap-y-12">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
