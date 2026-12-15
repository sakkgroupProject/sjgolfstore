import Image from "next/image";
import Link from "next/link";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { categories, products } from "@/db/schema";
import { Field, PageHeader, Panel } from "@/components/admin/ui";
import { saveCategoryAction } from "@/app/actions/admin";

export const dynamic = "force-dynamic";

export default async function AdminCollections() {
  const rows = await db
    .select({
      category: categories,
      count: sql<number>`count(case when ${products.isActive} then 1 end)::int`,
    })
    .from(categories)
    .leftJoin(products, eq(categories.id, products.categoryId))
    .groupBy(categories.id)
    .orderBy(categories.sortOrder);

  const active = await db.select({ v: sql<number>`count(*)::int` }).from(products).where(eq(products.isActive, true));

  return (
    <div>
      <PageHeader
        title="Collections"
        subtitle="Collections drive storefront navigation, category pages, and SEO URLs"
        actions={<Link href="/admin/products/new" className="btn btn-dark px-4 py-2.5">Add product</Link>}
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {rows.map(({ category, count }) => (
          <Link
            key={category.id}
            href={`/admin/products?category=${category.id}`}
            className="group overflow-hidden rounded-sm border border-[#e2e6e2] bg-white transition hover:border-forest"
          >
            <div className="relative aspect-[16/10] bg-paper-warm">
              {category.imageUrl ? (
                <Image src={category.imageUrl} alt={category.name} fill sizes="320px" className="object-cover transition-transform group-hover:scale-105" />
              ) : null}
            </div>
            <div className="p-4">
              <p className="text-sm font-semibold">{category.name}</p>
              <p className="mt-0.5 text-xs text-ink-soft">/{category.slug}</p>
              <p className="mt-3 text-xs text-ink-soft">{count} active products</p>
            </div>
          </Link>
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Collection settings">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b border-[#eef1ee] text-left text-[0.62rem] uppercase tracking-[0.14em] text-ink-soft">
                  <th className="py-2.5 pr-4">Collection</th>
                  <th className="py-2.5 pr-4">Handle</th>
                  <th className="py-2.5 pr-4">Descriptor</th>
                  <th className="py-2.5 pr-4">Active</th>
                  <th className="py-2.5 pr-4">SEO title</th>
                  <th className="py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f1f3f1]">
                {rows.map(({ category, count }) => (
                  <tr key={category.id}>
                    <td className="py-3 pr-4 font-medium">{category.name}</td>
                    <td className="py-3 pr-4 text-ink-soft">/{category.slug}</td>
                    <td className="py-3 pr-4 text-ink-soft">{category.tagline}</td>
                    <td className="py-3 pr-4">{count}</td>
                    <td className="py-3 pr-4 text-xs text-ink-soft">{category.seoTitle || `${category.name} | SJ Golf`}</td>
                    <td className="py-3">{category.isActive ? "Active" : "Hidden"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs text-ink-soft">
            {Number(active[0]?.v ?? 0)} active products across {rows.length} collections.
          </p>
        </Panel>

        <Panel title="Add collection">
          <form action={saveCategoryAction} className="grid gap-3">
            <Field label="Name">
              <input name="name" required className="field" placeholder="Rangefinders" />
            </Field>
            <Field label="Handle (slug)" hint="Auto-generated if blank">
              <input name="slug" className="field" placeholder="rangefinders" />
            </Field>
            <Field label="Tagline">
              <input name="tagline" className="field" placeholder="Precision distance optics" />
            </Field>
            <Field label="Image URL">
              <input name="imageUrl" className="field" placeholder="/images/1325724.jpg" />
            </Field>
            <Field label="Sort order">
              <input name="sortOrder" type="number" defaultValue={rows.length} className="field" />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="isActive" defaultChecked className="size-4 accent-[#14392c]" /> Active
            </label>
            <button className="btn btn-dark mt-2">Create collection</button>
          </form>
        </Panel>
      </div>
    </div>
  );
}
