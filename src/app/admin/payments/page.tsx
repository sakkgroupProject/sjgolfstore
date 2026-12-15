import Link from "next/link";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { orders, settings, transactions } from "@/db/schema";
import { getStripeModeStatus } from "@/lib/stripe";
import { formatDateTime, formatMoney } from "@/lib/format";
import { Badge, PageHeader, Panel, StatCard, Table } from "@/components/admin/ui";

export const dynamic = "force-dynamic";

export default async function AdminPayments() {
  const stripeStatus = getStripeModeStatus();
  const stripeReady = stripeStatus.configured;
  const [summary, tx, failed, refunds, provider] = await Promise.all([
    db
      .select({
        successful: sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.type} = 'sale' and ${transactions.status} = 'success'),0)::int`,
        pending: sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.status} = 'pending'),0)::int`,
        refunded: sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.type} = 'refund' and ${transactions.status} = 'success'),0)::int`,
        failedCount: sql<number>`count(*) filter (where ${transactions.status} in ('failed', 'failure'))::int`,
      })
      .from(transactions),
    db
      .select({ tx: transactions, order: orders })
      .from(transactions)
      .leftJoin(orders, eq(orders.id, transactions.orderId))
      .orderBy(desc(transactions.id))
      .limit(25),
    db
      .select()
      .from(transactions)
      .where(inArray(transactions.status, ["failed", "failure"]))
      .orderBy(desc(transactions.id))
      .limit(10),
    db.select().from(transactions).where(eq(transactions.type, "refund")).orderBy(desc(transactions.id)).limit(10),
    db.select().from(settings).where(eq(settings.group, "payments")),
  ]);

  return (
    <div>
      <PageHeader title="Payments" subtitle="Transactions, failures and refunds across the gateway" />

      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Successful" value={formatMoney(summary[0]?.successful ?? 0)} accent />
        <StatCard label="Pending" value={formatMoney(summary[0]?.pending ?? 0)} />
        <StatCard label="Refunded" value={formatMoney(summary[0]?.refunded ?? 0)} />
        <StatCard label="Failed" value={String(summary[0]?.failedCount ?? failed.length)} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Panel title="Transactions">
          <Table head={["Transaction", "Order", "Customer", "Type", "Amount", "Status", "Date"]}>
            {tx.map(({ tx: t, order }) => (
              <tr key={t.id}>
                <td className="py-3 pr-4">
                  <span className="block font-medium">{t.providerTxId}</span>
                  <span className="block text-xs text-ink-soft">{t.cardBrand} •••• {t.last4}</span>
                </td>
                <td className="py-3 pr-4">
                  {order ? (
                    <Link href={`/admin/orders/${order.id}`} className="text-forest hover:underline">
                      #{order.orderNumber}
                    </Link>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-3 pr-4 text-ink-soft">{order?.email ?? "—"}</td>
                <td className="py-3 pr-4 capitalize">{t.type}</td>
                <td className="py-3 pr-4 font-semibold">{formatMoney(t.amountCents)}</td>
                <td className="py-3 pr-4"><Badge>{t.status}</Badge></td>
                <td className="py-3 whitespace-nowrap text-xs text-ink-soft">{formatDateTime(t.createdAt)}</td>
              </tr>
            ))}
          </Table>
        </Panel>

        <div className="space-y-6">
          <Panel
            title="Gateway settings"
            action={
              <Badge>
                {stripeStatus.mode === "mismatch"
                  ? "Key mismatch"
                  : stripeReady
                    ? `Stripe ${stripeStatus.mode}`
                    : "Stripe not configured"}
              </Badge>
            }
          >
            <ul className="space-y-2 text-sm">
              <li className="flex items-center justify-between border-b border-[#f1f3f1] pb-2">
                <span className="text-ink-soft">Stripe server &amp; client keys</span>
                <span className="font-semibold">
                  {stripeStatus.mode === "mismatch"
                    ? "Mismatch (live/test)"
                    : stripeReady
                      ? `${stripeStatus.mode}${stripeStatus.isRestrictedKey ? " (restricted key)" : ""}`
                      : "Missing in .env"}
                </span>
              </li>
              <li className="flex items-center justify-between border-b border-[#f1f3f1] pb-2">
                <span className="text-ink-soft">Stripe webhook secret</span>
                <span className="font-semibold">{stripeStatus.webhookConfigured ? "Configured via .env" : "Missing in .env"}</span>
              </li>
              {provider.map((p) => (
                <li key={p.key} className="flex items-center justify-between border-b border-[#f1f3f1] pb-2 last:border-0">
                  <span className="text-ink-soft">{p.label}</span>
                  <span className="font-semibold">{p.value || "—"}</span>
                </li>
              ))}
            </ul>
            {stripeStatus.issue ? (
              <p className="mt-3 text-xs font-medium text-red-700">{stripeStatus.issue}</p>
            ) : null}
            <p className="mt-4 text-xs leading-relaxed text-ink-soft">
              Stripe API keys (<code>STRIPE_SECRET_KEY</code>, <code>NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY</code>, and{" "}
              <code>STRIPE_WEBHOOK_SECRET</code>) are read from server environment variables. The mode of your{" "}
              <code>sk_</code> / <code>rk_</code> and <code>pk_</code> keys determines live vs test Stripe processing.
            </p>
            <Link href="/admin/settings" className="mt-4 inline-block text-xs font-semibold text-forest">
              Edit payment settings →
            </Link>
          </Panel>

          <Panel title="Refunds">
            {refunds.length ? (
              <ul className="space-y-2.5 text-sm">
                {refunds.map((r) => (
                  <li key={r.id} className="flex items-center justify-between border-b border-[#f1f3f1] pb-2 last:border-0">
                    <span className="text-ink-soft">{r.providerTxId}</span>
                    <span className="font-semibold">{formatMoney(r.amountCents)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-soft">No refunds processed yet.</p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
