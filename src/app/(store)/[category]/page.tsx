import { cache } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { pages } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { getCategoryBySlug } from "@/lib/catalog";
import { ShopView, type ShopSearchParams } from "@/components/store/shop-view";
import { StaticPageView } from "@/components/store/static-page";

type Params = { params: Promise<{ category: string }>; searchParams: Promise<ShopSearchParams> };

const resolve = cache(async (slug: string) => {
  const category = await getCategoryBySlug(slug);
  if (category) return { kind: "category" as const, category };
  const pageRows = await db
    .select()
    .from(pages)
    .where(and(eq(pages.slug, slug), eq(pages.isPublished, true)))
    .limit(1);
  if (pageRows[0]) return { kind: "page" as const, page: pageRows[0] };
  if (slug === "custom-orders") {
    return {
      kind: "page" as const,
      page: {
        id: 0,
        slug: "custom-orders",
        title: "Custom Bulk & Corporate Orders",
        body: "Outfit your club, tournament, or corporate outing with custom embroidered gear and logo golf balls.",
        seoTitle: "Custom Orders",
        seoDescription: "Request a custom bulk quotation from SJ Golf Store.",
        isPublished: true,
        updatedAt: new Date(),
      },
    };
  }
  return null;
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { category: slug } = await params;
  const found = await resolve(slug);
  if (!found) return { title: "Page not found" };
  if (found.kind === "category") {
    const c = found.category;
    return {
      title: c.seoTitle || c.name,
      description: c.seoDescription || c.description,
      alternates: { canonical: `/${c.slug}` },
      openGraph: {
        title: c.name,
        description: c.description,
        images: c.imageUrl ? [c.imageUrl] : undefined,
      },
    };
  }
  return {
    title: found.page.seoTitle || found.page.title,
    description: found.page.seoDescription || undefined,
    alternates: { canonical: `/${found.page.slug}` },
    openGraph: {
      title: found.page.seoTitle || found.page.title,
      description: found.page.seoDescription || undefined,
    },
  };
}

export default async function CollectionPage({ params, searchParams }: Params) {
  const [{ category: slug }, sp] = await Promise.all([params, searchParams]);
  const found = await resolve(slug);

  if (!found) notFound();

  if (found.kind === "page") {
    if (slug === "custom-orders") {
      const user = await getCurrentUser();
      if (!user) {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(sp)) {
          if (typeof v === "string") qs.set(k, v);
        }
        const target = qs.toString() ? `/custom-orders?${qs.toString()}` : "/custom-orders";
        redirect(`/account/login?next=${encodeURIComponent(target)}`);
      }
    }
    return <StaticPageView slug={slug} fallbackPage={found.page} />;
  }

  const category = found.category;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sjgolfstore.com";
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: siteUrl },
      { "@type": "ListItem", position: 2, name: category.name, item: `${siteUrl}/${category.slug}` },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <ShopView
        basePath={`/${category.slug}`}
        eyebrow={category.tagline}
        title={category.name}
        description={category.description}
        heroImage={category.imageUrl}
        categorySlug={category.slug}
        params={sp}
      />
    </>
  );
}
