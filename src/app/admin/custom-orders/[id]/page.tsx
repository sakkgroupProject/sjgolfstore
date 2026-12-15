import Image from "next/image";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { contactEnquiries } from "@/db/schema";
import { formatDateTime } from "@/lib/format";
import { Badge, PageHeader, Panel } from "@/components/admin/ui";
import { updateEnquiryStatusAction } from "@/app/actions/admin";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || url.startsWith("/");
}

export default async function CustomOrderDetail({ params }: Params) {
  const { id } = await params;
  const enquiryId = Number(id);
  if (!Number.isInteger(enquiryId) || enquiryId <= 0) notFound();

  const [order] = await db
    .select()
    .from(contactEnquiries)
    .where(eq(contactEnquiries.id, enquiryId));

  if (!order) notFound();

  const parts = order.message.split("\n");
  const getField = (prefix: string) =>
    parts.find((p) => p.startsWith(prefix))?.replace(prefix, "").trim() || "N/A";

  const quantity = getField("Quantity:");
  const model = getField("Model:");
  const color = getField("Color:");
  const logoUrl = getField("Logo URL:");
  const notes = getField("Additional Notes:");
  const validLogo = logoUrl !== "N/A" && logoUrl !== "No logo uploaded" && isSafeHttpUrl(logoUrl);

  return (
    <div>
      <PageHeader
        title={`Custom Order #${order.id}`}
        subtitle={formatDateTime(order.createdAt)}
        breadcrumb={[{ href: "/admin/custom-orders", label: "Custom Orders" }, { label: `Order #${order.id}` }]}
      />

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Panel title="Request Details">
            <div className="grid grid-cols-2 gap-x-4 gap-y-6">
              <div>
                <p className="mb-1 text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-ink-soft">Product Type</p>
                <p className="font-medium text-ink">{order.subject.replace("Quotation:", "").trim()}</p>
              </div>
              <div>
                <p className="mb-1 text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-ink-soft">Quantity</p>
                <p className="font-medium text-ink">{quantity}</p>
              </div>
              <div>
                <p className="mb-1 text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-ink-soft">Model / Style</p>
                <p className="font-medium text-ink">{model}</p>
              </div>
              <div>
                <p className="mb-1 text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-ink-soft">Color</p>
                <p className="font-medium text-ink">{color}</p>
              </div>
            </div>

            {notes !== "N/A" && notes !== "" ? (
              <div className="mt-6 border-t border-[#e2e6e2] pt-6">
                <p className="mb-2 text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-ink-soft">Additional Notes</p>
                <div className="whitespace-pre-wrap rounded-sm bg-[#f6f7f6] p-4 text-sm text-ink-soft">
                  {notes}
                </div>
              </div>
            ) : null}
          </Panel>

          <Panel title="Logo Asset">
            {validLogo ? (
              <div className="flex flex-col items-start gap-4">
                <div className="relative flex h-40 w-full items-center justify-center rounded border border-[#e2e6e2] bg-[#f8faf8] p-4">
                  <Image src={logoUrl} alt="Uploaded Logo" fill sizes="400px" unoptimized className="object-contain p-2" />
                </div>
                <a href={logoUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary px-4 py-2 text-sm">
                  Download Logo File
                </a>
              </div>
            ) : (
              <p className="text-sm text-ink-soft">No logo was uploaded for this request.</p>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Customer">
            <p className="font-semibold text-ink">{order.name}</p>
            <a href={`mailto:${order.email}`} className="mt-1 inline-block break-all text-sm text-forest hover:underline">
              {order.email}
            </a>
          </Panel>

          <Panel title="Status">
            <div className="mb-4">
              <Badge>{order.status}</Badge>
            </div>
            <form action={updateEnquiryStatusAction} className="space-y-3">
              <input type="hidden" name="id" value={order.id} />
              <select name="status" defaultValue={order.status} className="field">
                {["new", "open", "quoted", "replied", "closed"].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <button className="btn btn-dark w-full">Update status</button>
            </form>
            <p className="mt-4 text-xs text-ink-soft">
              Submitted on {formatDateTime(order.createdAt)}. Reply directly to the customer&apos;s email to proceed with pricing and proofs.
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}
