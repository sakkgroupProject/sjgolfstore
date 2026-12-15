import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { orderItems, orders, settings } from "@/db/schema";
import { formatDateTime } from "@/lib/format";
import { PrintButton } from "../invoice/print-button";

export const dynamic = "force-dynamic";

export default async function PackingSlipPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) notFound();

  const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const order = rows[0];
  if (!order) notFound();

  const [items, settingRows] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db.select().from(settings),
  ]);

  const settingMap = Object.fromEntries(settingRows.map((s) => [s.key, s.value]));
  const storeName = settingMap.store_name || "SJ Golf Store";
  const storeAddress = settingMap.store_address || "2100 Magnum Ave, Suite 120, Orlando, FL 32809";
  const storeEmail = settingMap.store_email || "support@sjgolfstore.com";

  return (
    <div className="min-h-[80vh] bg-white p-8 text-black print:p-0">
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          nav, aside, header { display: none !important; }
          main { margin: 0 !important; padding: 0 !important; background: white !important; width: 100% !important; max-width: 100% !important; }
          .admin-shell-container { margin: 0 !important; padding: 0 !important; max-width: 100% !important; }
          body { font-size: 12pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; background: white; }
          .print-container { max-width: 100% !important; border: none !important; box-shadow: none !important; padding: 0 !important; }
        }
      `}} />

      <div className="print-container mx-auto max-w-4xl border border-gray-200 bg-white p-10 shadow-sm">
        <div className="mb-8 flex items-start justify-between border-b border-gray-200 pb-8">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">PACKING SLIP</h1>
            <p className="mt-1 text-gray-500">Order #{order.orderNumber}</p>
            <p className="text-gray-500">{formatDateTime(order.createdAt)}</p>
          </div>
          <div className="text-right">
            <h2 className="text-xl font-bold">{storeName}</h2>
            <p className="mt-1 max-w-xs text-sm text-gray-500">
              {storeAddress}<br />
              {storeEmail}
            </p>
          </div>
        </div>

        <div className="mb-10 grid grid-cols-2 gap-10">
          <div>
            <h3 className="mb-3 border-b border-gray-200 pb-2 font-semibold text-gray-900">Ship To:</h3>
            <p className="text-base font-medium leading-relaxed text-gray-700">
              {order.firstName} {order.lastName}<br />
              {order.address1}{order.address2 ? <><br />{order.address2}</> : ""}<br />
              {order.city}, {order.state} {order.postalCode}<br />
              {order.country}
            </p>
          </div>
          <div>
            <h3 className="mb-3 border-b border-gray-200 pb-2 font-semibold text-gray-900">Order Details:</h3>
            <p className="text-sm leading-relaxed text-gray-700">
              Shipping Method: <strong className="uppercase">{order.shippingMethod}</strong><br />
              Email: {order.email}<br />
              Phone: {order.phone || "N/A"}
            </p>
          </div>
        </div>

        {order.notes ? (
          <div className="mb-10 rounded border border-gray-200 bg-gray-50 p-4">
            <h3 className="mb-1 text-sm font-semibold text-gray-900">Customer Notes:</h3>
            <p className="text-sm italic text-gray-700">{order.notes}</p>
          </div>
        ) : null}

        <table className="mb-10 w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-gray-400 bg-gray-50">
              <th className="w-24 px-4 py-3 text-center font-bold text-gray-900">Packed</th>
              <th className="px-2 py-3 text-center font-bold text-gray-900">Qty</th>
              <th className="px-4 py-3 font-bold text-gray-900">Item Description</th>
              <th className="px-4 py-3 font-bold text-gray-900">SKU</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-gray-200">
                <td className="px-4 py-4 text-center">
                  <div className="mx-auto h-6 w-6 rounded border-2 border-gray-400" />
                </td>
                <td className="px-2 py-4 text-center text-lg font-bold">{item.quantity}</td>
                <td className="px-4 py-4">
                  <p className="text-base font-semibold text-gray-900">{item.title}</p>
                  {item.variantTitle ? <p className="mt-1 text-sm text-gray-600">Variant: <strong>{item.variantTitle}</strong></p> : null}
                </td>
                <td className="px-4 py-4 font-mono text-xs text-gray-600">{item.sku}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-16 border-t border-gray-200 pt-8 text-center text-sm text-gray-500">
          <p className="font-medium text-gray-800">Enjoy your gear!</p>
          <p>Please inspect your items upon arrival. For returns or issues, contact {storeEmail}</p>

          <PrintButton label="Print Packing Slip" />
        </div>
      </div>
    </div>
  );
}
