import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, jobs, settings, transactions, webhooks } from "@/db/schema";
import { getStripeModeStatus } from "@/lib/stripe";
import { formatDateTime, formatMoney } from "@/lib/format";
import { Badge, PageHeader, Panel, StatCard, Table } from "@/components/admin/ui";
import { retryWebhookAction } from "@/app/actions/admin";

export const dynamic = "force-dynamic";

function isNonPlaceholder(value: string | undefined, pattern: RegExp): boolean {
  return Boolean(value && pattern.test(value.trim()) && !value.includes("XXXX"));
}

async function measureDbLatencyMs(): Promise<number> {
  const start = Date.now();
  await db.execute(sql`SELECT 1`);
  return Date.now() - start;
}

export default async function AdminSystem() {
  const dbLatencyMs = await measureDbLatencyMs();

  const [hookRows, jobRows, logs, failedTx, configRows] = await Promise.all([
    db.select().from(webhooks).orderBy(desc(webhooks.id)),
    db.select().from(jobs).orderBy(desc(jobs.id)).limit(10),
    db.select().from(auditLogs).orderBy(desc(auditLogs.id)).limit(20),
    db.select().from(transactions).where(eq(transactions.status, "failed")).orderBy(desc(transactions.id)).limit(5),
    db.select().from(settings).where(eq(settings.group, "analytics")),
  ]);

  const stripeStatus = getStripeModeStatus();
  const imageKitReady = Boolean(
    process.env.IMAGEKIT_PRIVATE_KEY &&
      process.env.IMAGEKIT_PUBLIC_KEY &&
      process.env.NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT,
  );
  const gaId = configRows.find((r) => r.key === "ga_measurement_id")?.value;
  const gaReady = isNonPlaceholder(gaId, /^G-[A-Z0-9]+$/i);

  const health = [
    { name: "Database", status: "healthy", detail: `PostgreSQL · ${dbLatencyMs} ms live query` },
    {
      name: "Stripe gateway",
      status: stripeStatus.configured
        ? stripeStatus.webhookConfigured
          ? "healthy"
          : "degraded"
        : stripeStatus.mode === "mismatch"
          ? "failing"
          : "unconfigured",
      detail:
        stripeStatus.issue ??
        `Stripe ${stripeStatus.mode}${stripeStatus.isRestrictedKey ? " (restricted key)" : ""} & webhook configured`,
    },
    {
      name: "ImageKit storage",
      status: imageKitReady ? "healthy" : "unconfigured",
      detail: imageKitReady ? "ImageKit keys & endpoint configured" : "ImageKit environment variables missing",
    },
    {
      name: "Analytics (GA4)",
      status: gaReady ? "healthy" : "unconfigured",
      detail: gaReady ? `GA4 · ${gaId}` : "Set a valid GA4 Measurement ID in Admin → SEO",
    },
  ];
  const healthyCount = health.filter((h) => h.status === "healthy").length;

  return (
    <div>
      <PageHeader title="System health" subtitle="Live integration status, background jobs and the admin audit trail" />

      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Services healthy" value={`${healthyCount}/${health.length}`} accent />
        <StatCard label="Failed webhooks" value={String(hookRows.reduce((s, h) => s + h.failureCount, 0))} />
        <StatCard label="Failed jobs" value={String(jobRows.filter((j) => j.status === "failed").length)} />
        <StatCard label="Failed payments" value={String(failedTx.length)} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Service health">
          <ul className="space-y-3">
            {health.map((h) => (
              <li key={h.name} className="flex items-center justify-between border-b border-[#f1f3f1] pb-3 last:border-0">
                <span>
                  <span className="block text-sm font-medium">{h.name}</span>
                  <span className="text-xs text-ink-soft">{h.detail}</span>
                </span>
                <Badge>{h.status}</Badge>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Webhooks">
          <Table head={["Webhook", "Endpoint", "Status", "Last received", "Actions"]}>
            {hookRows.map((h) => (
              <tr key={h.id}>
                <td className="py-3 pr-4 font-medium">{h.name}</td>
                <td className="py-3 pr-4 font-mono text-xs text-ink-soft">{h.endpoint}</td>
                <td className="py-3 pr-4"><Badge>{h.status}</Badge></td>
                <td className="py-3 pr-4 whitespace-nowrap text-xs text-ink-soft">{formatDateTime(h.lastReceivedAt)}</td>
                <td className="py-3">
                  <form action={retryWebhookAction}>
                    <input type="hidden" name="id" value={h.id} />
                    <button className="btn btn-light px-2.5 py-1.5 text-[0.65rem]">Reset status</button>
                  </form>
                </td>
              </tr>
            ))}
          </Table>
        </Panel>

        <Panel title="Background jobs">
          <Table head={["Job", "Status", "Duration", "When"]}>
            {jobRows.map((j) => (
              <tr key={j.id}>
                <td className="py-3 pr-4 font-medium">{j.name}</td>
                <td className="py-3 pr-4"><Badge>{j.status}</Badge></td>
                <td className="py-3 pr-4">{j.durationMs ? `${j.durationMs} ms` : "—"}</td>
                <td className="py-3 whitespace-nowrap text-xs text-ink-soft">{formatDateTime(j.createdAt)}</td>
              </tr>
            ))}
          </Table>
          {failedTx.length ? (
            <p className="mt-3 text-xs text-ink-soft">
              Latest failed payment: {formatMoney(failedTx[0].amountCents)} · {formatDateTime(failedTx[0].createdAt)}
            </p>
          ) : null}
        </Panel>

        <Panel title="Audit log">
          <ul className="space-y-3">
            {logs.map((l) => (
              <li key={l.id} className="border-b border-[#f1f3f1] pb-3 text-sm last:border-0 last:pb-0">
                <p className="font-medium">
                  {l.actor} — {l.action}
                </p>
                <p className="text-xs text-ink-soft">{l.resource}</p>
                <p className="text-xs text-ink-soft">{l.detail}</p>
                <p className="mt-0.5 text-[0.7rem] text-ink-soft">
                  {formatDateTime(l.createdAt)} · {l.ip}
                </p>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
