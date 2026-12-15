import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { products, reviews } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { Badge, PageHeader, Panel, StatCard, Table } from "@/components/admin/ui";
import { updateReviewAction } from "@/app/actions/admin";

export const dynamic = "force-dynamic";

export default async function AdminReviews() {
  const [rows, statsRows] = await Promise.all([
    db
      .select({ review: reviews, product: products })
      .from(reviews)
      .leftJoin(products, eq(products.id, reviews.productId))
      .orderBy(desc(reviews.id))
      .limit(60),
    db
      .select({
        total: sql<number>`count(*)::int`,
        pending: sql<number>`count(*) filter (where ${reviews.status} = 'pending')::int`,
        approved: sql<number>`count(*) filter (where ${reviews.status} = 'approved')::int`,
        avg: sql<number>`coalesce(avg(${reviews.rating}), 0)`,
      })
      .from(reviews),
  ]);

  const stat = statsRows[0] ?? { total: 0, pending: 0, approved: 0, avg: 0 };

  return (
    <div>
      <PageHeader title="Reviews" subtitle="Moderate customer reviews before they appear on product pages" />

      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Total reviews" value={String(stat.total)} accent />
        <StatCard label="Pending moderation" value={String(stat.pending)} />
        <StatCard label="Approved" value={String(stat.approved)} />
        <StatCard label="Average rating" value={`${Number(stat.avg).toFixed(1)} / 5`} />
      </div>

      <div className="mt-6">
        <Panel title="All reviews">
          <Table head={["Product", "Customer", "Rating", "Review", "Date", "Status", "Moderate"]}>
            {rows.map(({ review, product }) => (
              <tr key={review.id}>
                <td className="py-3 pr-4">
                  {product ? (
                    <Link href={`/admin/products/${product.id}`} className="font-medium hover:text-forest">
                      {product.title}
                    </Link>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-3 pr-4">{review.customerName}</td>
                <td className="py-3 pr-4">{"★".repeat(review.rating)}</td>
                <td className="max-w-sm py-3 pr-4">
                  <span className="block font-medium">{review.title}</span>
                  <span className="block text-xs text-ink-soft">{review.body}</span>
                </td>
                <td className="py-3 pr-4 whitespace-nowrap text-xs text-ink-soft">{formatDate(review.createdAt)}</td>
                <td className="py-3 pr-4"><Badge>{review.status}</Badge></td>
                <td className="py-3">
                  <div className="flex gap-1.5">
                    {["approved", "rejected", "pending"].map((s) => (
                      <form key={s} action={updateReviewAction}>
                        <input type="hidden" name="id" value={review.id} />
                        <input type="hidden" name="status" value={s} />
                        <button className="btn btn-light px-2 py-1.5 text-[0.6rem] capitalize">{s}</button>
                      </form>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </Panel>
      </div>
    </div>
  );
}
