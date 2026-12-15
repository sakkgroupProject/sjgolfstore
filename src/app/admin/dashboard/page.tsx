import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications, orderItems, orders, products, users, variants } from "@/db/schema";
import { formatDate, formatMoney } from "@/lib/format";
import { Badge, MiniBarChart, PageHeader, Panel, StatCard, Table } from "@/components/admin/ui";

export const dynamic = "force-dynamic";

function buildDailyChart(dailyRevenueRows: Array<{ day: string; total: number }>) {
  const dailyMap = new Map(dailyRevenueRows.map((r) => [r.day, Number(r.total)]));
  const chart: number[] = [];
  const chartLabels: string[] = [];
  const nowMs = Date.now();
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(nowMs - i * 86400_000);
    const key = d.toISOString().slice(0, 10);
    chart.push(dailyMap.get(key) ?? 0);
    chartLabels.push(`${d.getUTCMonth() + 1}/${d.getUTCDate()}`);
  }
  return { chart, chartLabels };
}

export default async function AdminDashboard() {
  const [orderMetrics, variantMetrics, customerCount, productCount, recent, topProducts, unread, dailyRevenueRows] =
    await Promise.all([
      db
        .select({
          revenue: sql<number>`coalesce(sum(case when ${orders.paymentStatus} = 'paid' then ${orders.totalCents} else 0 end), 0)::int`,
          orderCount: sql<number>`count(*)::int`,
          pending: sql<number>`coalesce(sum(case when ${orders.fulfillmentStatus} = 'unfulfilled' then 1 else 0 end), 0)::int`,
          processing: sql<number>`coalesce(sum(case when ${orders.fulfillmentStatus} = 'processing' then 1 else 0 end), 0)::int`,
          refunded: sql<number>`coalesce(sum(case when ${orders.paymentStatus} = 'refunded' then 1 else 0 end), 0)::int`,
          aov: sql<number>`coalesce(avg(${orders.totalCents}), 0)::int`,
          todaySales: sql<number>`coalesce(sum(case when ${orders.paymentStatus} = 'paid' and ${orders.createdAt} > now() - interval '1 day' then ${orders.totalCents} else 0 end), 0)::int`,
        })
        .from(orders),
      db
        .select({
          lowStock: sql<number>`coalesce(sum(case when ${variants.inventoryQty} > 0 and ${variants.inventoryQty} <= 5 then 1 else 0 end), 0)::int`,
          outOfStock: sql<number>`coalesce(sum(case when ${variants.inventoryQty} = 0 then 1 else 0 end), 0)::int`,
        })
        .from(variants),
      db.select({ v: sql<number>`count(*)::int` }).from(users).where(eq(users.role, "customer")),
      db.select({ v: sql<number>`count(*)::int` }).from(products).where(eq(products.isActive, true)),
      db.select().from(orders).orderBy(desc(orders.id)).limit(8),
      db
        .select({
          title: orderItems.title,
          units: sql<number>`sum(${orderItems.quantity})::int`,
          revenue: sql<number>`sum(${orderItems.totalCents})::int`,
        })
        .from(orderItems)
        .groupBy(orderItems.title)
        .orderBy(desc(sql`sum(${orderItems.totalCents})`))
        .limit(5),
      db.select().from(notifications).where(eq(notifications.isRead, false)).orderBy(desc(notifications.id)).limit(5),
      db
        .select({
          day: sql<string>`to_char(date_trunc('day', ${orders.createdAt}), 'YYYY-MM-DD')`,
          total: sql<number>`coalesce(sum(${orders.totalCents}), 0)::int`,
        })
        .from(orders)
        .where(sql`${orders.paymentStatus} = 'paid' and ${orders.createdAt} >= date_trunc('day', now() - interval '13 days')`)
        .groupBy(sql`date_trunc('day', ${orders.createdAt})`),
    ]);

  const stats = orderMetrics[0] ?? {
    revenue: 0,
    orderCount: 0,
    pending: 0,
    processing: 0,
    refunded: 0,
    aov: 0,
    todaySales: 0,
  };
  const vStats = variantMetrics[0] ?? { lowStock: 0, outOfStock: 0 };

  const revenueCents = Number(stats.revenue);
  const orderTotal = Number(stats.orderCount);
  const { chart, chartLabels } = buildDailyChart(dailyRevenueRows);

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Store performance at a glance"
        breadcrumb={[{ href: "/admin/dashboard", label: "Admin" }, { label: "Dashboard" }]}
        actions={
          <>
            <Link href="/admin/products/new" className="btn btn-dark px-4 py-2.5">Add product</Link>
            <Link href="/admin/orders?status=processing" className="btn btn-light px-4 py-2.5">Process orders</Link>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Revenue (paid)" value={formatMoney(revenueCents)} hint="All-time paid orders" accent />
        <StatCard label="Orders" value={String(orderTotal)} hint={`${Number(stats.pending)} awaiting fulfillment`} />
        <StatCard label="Customers" value={String(Number(customerCount[0]?.v ?? 0))} hint="Registered accounts" />
        <StatCard label="Products" value={String(Number(productCount[0]?.v ?? 0))} hint="Active catalogue" />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Today's sales" value={formatMoney(Number(stats.todaySales))} />
        <StatCard label="Avg order value" value={formatMoney(Number(stats.aov))} />
        <StatCard label="Processing" value={String(Number(stats.processing))} />
        <StatCard label="Low stock" value={String(Number(vStats.lowStock))} />
        <StatCard label="Out of stock" value={String(Number(vStats.outOfStock))} />
        <StatCard label="Refunds" value={String(Number(stats.refunded))} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Revenue — last 14 days" action={<span className="text-xs text-ink-soft">Paid orders</span>}>
          <MiniBarChart data={chart} labels={chartLabels} />
        </Panel>
        <Panel title="Top products" action={<Link href="/admin/analytics" className="text-xs text-forest">Analytics →</Link>}>
          <ul className="space-y-3">
            {topProducts.map((p) => (
              <li key={p.title} className="flex items-start justify-between gap-4">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{p.title}</span>
                  <span className="text-xs text-ink-soft">{p.units} units sold</span>
                </span>
                <span className="whitespace-nowrap text-sm font-semibold">{formatMoney(Number(p.revenue))}</span>
              </li>
            ))}
            {!topProducts.length ? <li className="text-sm text-ink-soft">No sales recorded yet.</li> : null}
          </ul>
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Recent orders" action={<Link href="/admin/orders" className="text-xs text-forest">All orders →</Link>}>
          <Table head={["Order", "Customer", "Date", "Total", "Payment", "Fulfillment"]}>
            {recent.map((o) => (
              <tr key={o.id}>
                <td className="py-2.5 pr-4">
                  <Link href={`/admin/orders/${o.id}`} className="font-semibold text-forest hover:underline">
                    #{o.orderNumber}
                  </Link>
                </td>
                <td className="py-2.5 pr-4">{o.firstName} {o.lastName}</td>
                <td className="py-2.5 pr-4 text-ink-soft">{formatDate(o.createdAt)}</td>
                <td className="py-2.5 pr-4 font-semibold">{formatMoney(o.totalCents)}</td>
                <td className="py-2.5 pr-4"><Badge>{o.paymentStatus}</Badge></td>
                <td className="py-2.5"><Badge>{o.fulfillmentStatus}</Badge></td>
              </tr>
            ))}
          </Table>
        </Panel>

        <Panel title="Unread notifications" action={<Link href="/admin/notifications" className="text-xs text-forest">View all →</Link>}>
          <ul className="space-y-3">
            {unread.map((n) => (
              <li key={n.id} className="border-b border-[#f1f3f1] pb-3 last:border-0 last:pb-0">
                <p className="text-sm font-medium">{n.title}</p>
                <p className="mt-0.5 text-xs text-ink-soft">{n.body}</p>
              </li>
            ))}
            {!unread.length ? <li className="text-sm text-ink-soft">All caught up!</li> : null}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
