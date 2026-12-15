import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { cartItems, orderItems, orders, products, users } from "@/db/schema";
import { formatMoney } from "@/lib/format";
import { PageHeader, Panel, StatCard, Table } from "@/components/admin/ui";
import { AdvancedRevenueChart, ConversionFunnelChart } from "./recharts";

export const dynamic = "force-dynamic";

export default async function AdminAnalytics() {
  const [
    orderSummary,
    units,
    bestSellers,
    worstSellers,
    mostViewed,
    newCustomers,
    returningRows,
    cartCountRow,
    monthlyRows,
  ] = await Promise.all([
    db
      .select({
        revenue: sql<number>`coalesce(sum(case when ${orders.paymentStatus} = 'paid' then ${orders.totalCents} else 0 end),0)::int`,
        count: sql<number>`count(*)::int`,
        aov: sql<number>`coalesce(avg(${orders.totalCents}),0)::int`,
        uniqueCustomers: sql<number>`count(distinct ${orders.email})::int`,
      })
      .from(orders),
    db.select({ v: sql<number>`coalesce(sum(${orderItems.quantity}),0)::int` }).from(orderItems),
    db
      .select({ title: orderItems.title, units: sql<number>`sum(${orderItems.quantity})::int`, revenue: sql<number>`sum(${orderItems.totalCents})::int` })
      .from(orderItems)
      .groupBy(orderItems.title)
      .orderBy(desc(sql`sum(${orderItems.quantity})`))
      .limit(6),
    db
      .select({ title: products.title, units: products.unitsSold })
      .from(products)
      .where(eq(products.isActive, true))
      .orderBy(products.unitsSold)
      .limit(5),
    db
      .select({
        title: products.title,
        views: products.views,
        totalViews: sql<number>`sum(${products.views}) over()::int`,
      })
      .from(products)
      .orderBy(desc(products.views))
      .limit(6),
    db.select({ v: sql<number>`count(*)::int` }).from(users).where(sql`${users.role} = 'customer' and ${users.createdAt} > now() - interval '30 days'`),
    db
      .select({ userId: orders.userId })
      .from(orders)
      .where(sql`${orders.userId} is not null`)
      .groupBy(orders.userId)
      .having(sql`count(*) > 1`),
    db.select({ v: sql<number>`coalesce(sum(${cartItems.quantity}), 0)::int` }).from(cartItems),
    db
      .select({
        ym: sql<string>`to_char(date_trunc('month', ${orders.createdAt}), 'YYYY-MM')`,
        total: sql<number>`coalesce(sum(${orders.totalCents}), 0)::int`,
      })
      .from(orders)
      .where(sql`${orders.paymentStatus} = 'paid' and ${orders.createdAt} >= date_trunc('month', now() - interval '11 months')`)
      .groupBy(sql`date_trunc('month', ${orders.createdAt})`),
  ]);

  const revenue = Number(orderSummary[0]?.revenue ?? 0);
  const orderCount = Number(orderSummary[0]?.count ?? 0);
  const returningCount = returningRows.length;
  const uniqueCustomers = Number(orderSummary[0]?.uniqueCustomers ?? 0);
  const clv = uniqueCustomers ? Math.round(revenue / uniqueCustomers) : 0;
  const totalViews = Math.max(Number(mostViewed[0]?.totalViews ?? 0), 0);

  const monthlyMap = new Map(monthlyRows.map((r) => [r.ym, Number(r.total)]));
  const chartData: { month: string; revenue: number }[] = [];
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const now = new Date();
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    chartData.push({
      month: monthNames[d.getUTCMonth()],
      revenue: (monthlyMap.get(ym) ?? 0) / 100,
    });
  }

  const activeCartItems = Number(cartCountRow[0]?.v ?? 0);
  const funnelBase = Math.max(totalViews, orderCount, 1);

  const funnel = [
    { label: "Product views", value: totalViews, pct: Math.round((totalViews / funnelBase) * 100) },
    { label: "Items in carts", value: activeCartItems, pct: Math.round((activeCartItems / funnelBase) * 100) },
    { label: "Orders placed", value: orderCount, pct: Math.round((orderCount / funnelBase) * 100) },
  ];

  return (
    <div>
      <PageHeader title="Analytics" subtitle="Sales, product and conversion performance" />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Revenue (paid)" value={formatMoney(revenue)} accent />
        <StatCard label="Orders" value={String(orderCount)} />
        <StatCard label="Average order value" value={formatMoney(Number(orderSummary[0]?.aov ?? 0))} />
        <StatCard label="Units sold" value={String(Number(units[0]?.v ?? 0))} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Revenue by month (last 12 months)">
          <AdvancedRevenueChart data={chartData} />
        </Panel>
        <Panel title="Store activity funnel">
          <ConversionFunnelChart data={funnel} />
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Panel title="Best sellers">
          <Table head={["Product", "Units", "Revenue"]}>
            {bestSellers.map((p) => (
              <tr key={p.title}>
                <td className="py-2.5 pr-4">{p.title}</td>
                <td className="py-2.5 pr-4">{p.units}</td>
                <td className="py-2.5 font-semibold">{formatMoney(Number(p.revenue))}</td>
              </tr>
            ))}
          </Table>
        </Panel>

        <Panel title="Most viewed">
          <Table head={["Product", "Views"]}>
            {mostViewed.map((p) => (
              <tr key={p.title}>
                <td className="py-2.5 pr-4">{p.title}</td>
                <td className="py-2.5">{p.views.toLocaleString()}</td>
              </tr>
            ))}
          </Table>
        </Panel>

        <Panel title="Customers">
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between border-b border-[#f1f3f1] pb-3">
              <span className="text-ink-soft">New (30 days)</span>
              <span className="font-semibold">{Number(newCustomers[0]?.v ?? 0)}</span>
            </div>
            <div className="flex items-center justify-between border-b border-[#f1f3f1] pb-3">
              <span className="text-ink-soft">Returning customers</span>
              <span className="font-semibold">{returningCount}</span>
            </div>
            <div className="flex items-center justify-between border-b border-[#f1f3f1] pb-3">
              <span className="text-ink-soft">Unique buyers</span>
              <span className="font-semibold">{uniqueCustomers}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-soft">Avg spend per buyer</span>
              <span className="font-semibold">{formatMoney(clv)}</span>
            </div>
          </div>
        </Panel>
      </div>

      <div className="mt-6">
        <Panel title="Low performers">
          <Table head={["Product", "Units sold"]}>
            {worstSellers.map((p) => (
              <tr key={p.title}>
                <td className="py-2.5 pr-4">{p.title}</td>
                <td className="py-2.5">{p.units}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      </div>
    </div>
  );
}
