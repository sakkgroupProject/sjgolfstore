import Link from "next/link";
import { desc, like, notLike } from "drizzle-orm";
import { db } from "@/db";
import { contactEnquiries } from "@/db/schema";
import { formatDateTime } from "@/lib/format";
import { Badge, EmptyState, PageHeader, Panel } from "@/components/admin/ui";

export const dynamic = "force-dynamic";

export default async function AdminCustomOrders() {
  const [customOrders, enquiries] = await Promise.all([
    db
      .select()
      .from(contactEnquiries)
      .where(like(contactEnquiries.subject, "Quotation:%"))
      .orderBy(desc(contactEnquiries.createdAt))
      .limit(50),
    db
      .select()
      .from(contactEnquiries)
      .where(notLike(contactEnquiries.subject, "Quotation:%"))
      .orderBy(desc(contactEnquiries.createdAt))
      .limit(25),
  ]);

  return (
    <div>
      <PageHeader
        title="Custom Orders (B2B)"
        subtitle="Manage bulk wholesale and custom logo gear requests"
      />

      <div className="mt-6 space-y-6">
        <Panel title="Recent Quotation Requests">
          {customOrders.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#e2e6e2] text-[0.65rem] uppercase tracking-[0.1em] text-ink-soft">
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Customer</th>
                    <th className="px-4 py-3 font-semibold">Product</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f3f1]">
                  {customOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-[#fafbfa]">
                      <td className="px-4 py-4 whitespace-nowrap text-ink-soft">
                        {formatDateTime(order.createdAt)}
                      </td>
                      <td className="px-4 py-4">
                        <p className="font-semibold text-ink">{order.name}</p>
                        <p className="text-xs text-ink-soft">{order.email}</p>
                      </td>
                      <td className="px-4 py-4">
                        <span className="font-medium text-ink">
                          {order.subject.replace("Quotation:", "").trim()}
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        <Badge>{order.status}</Badge>
                      </td>
                      <td className="px-4 py-4 text-right">
                        <Link href={`/admin/custom-orders/${order.id}`} className="btn btn-outline px-3 py-1.5 text-xs">
                          View
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="No custom orders" body="When customers request custom quotes, they will appear here." />
          )}
        </Panel>

        <Panel title="General Contact Enquiries">
          {enquiries.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#e2e6e2] text-[0.65rem] uppercase tracking-[0.1em] text-ink-soft">
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Customer</th>
                    <th className="px-4 py-3 font-semibold">Subject</th>
                    <th className="px-4 py-3 font-semibold">Message</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f3f1]">
                  {enquiries.map((e) => (
                    <tr key={e.id} className="hover:bg-[#fafbfa]">
                      <td className="px-4 py-3 whitespace-nowrap text-xs text-ink-soft">{formatDateTime(e.createdAt)}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium">{e.name}</p>
                        <p className="text-xs text-ink-soft">{e.email}</p>
                      </td>
                      <td className="px-4 py-3">{e.subject || "—"}</td>
                      <td className="max-w-md px-4 py-3 text-xs text-ink-soft">{e.message}</td>
                      <td className="px-4 py-3"><Badge>{e.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="No general enquiries" body="Contact form submissions will appear here." />
          )}
        </Panel>
      </div>
    </div>
  );
}
