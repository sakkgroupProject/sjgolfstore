import type { Metadata } from "next";
import Link from "next/link";
import { ShopView, type ShopSearchParams } from "@/components/store/shop-view";
import { getCategories } from "@/lib/catalog";

export const metadata: Metadata = {
  title: "Search",
  description: "Search golf clubs, balls, bags, gloves, apparel and accessories at SJ Golf Store.",
  robots: { index: false, follow: true },
};

export default async function SearchPage({ searchParams }: { searchParams: Promise<ShopSearchParams> }) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q : "";

  if (!q.trim()) {
    const categories = await getCategories();
    return (
      <div className="wrap py-24 text-center">
        <p className="eyebrow">Search</p>
        <h1 className="mt-3 text-4xl">What are you looking for?</h1>
        <form action="/search" className="mx-auto mt-8 flex max-w-xl gap-2">
          <input name="q" placeholder="Try “driver”, “tour balls”, “stand bag”…" className="field py-3.5" />
          <button className="btn btn-primary px-6">Search</button>
        </form>
        <div className="mt-10 flex flex-wrap justify-center gap-2">
          {categories.slice(0, 8).map((c) => (
            <Link key={c.slug} href={`/${c.slug}`} className="chip hover:border-forest">
              {c.name}
            </Link>
          ))}
        </div>
      </div>
    );
  }

  return (
    <ShopView
      basePath="/search"
      eyebrow="Search Results"
      title={`“${q}”`}
      description="Refine your search results with the filters below."
      params={params}
    />
  );
}
