import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { orderItems, orders, settings, transactions } from "@/db/schema";
import { formatDateTime, formatMoney } from "@/lib/format";
import { PrintButton } from "./print-button";

export const dynamic = "force-dynamic";

export default async function InvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orderId = Number(id);
  if (!Number.isInteger(orderId) || orderId <= 0) notFound();

  const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const order = rows[0];
  if (!order) notFound();

  const [items, txRows, settingRows] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db.select().from(transactions).where(eq(transactions.orderId, order.id)),
    db.select().from(settings),
  ]);

  const settingMap = Object.fromEntries(settingRows.map((s) => [s.key, s.value]));
  const storeName = settingMap.store_name || "SJ Golf Store";
  const storeAddress = settingMap.store_address || "2100 Magnum Ave, Suite 120, Orlando, FL 32809";
  const storeEmail = settingMap.store_email || "support@sjgolfstore.com";
  const saleTx = txRows.find((t) => t.type === "sale") ?? txRows[0];

  return (
    <div className="min-h-[80vh] bg-white p-8 text-black print:p-0">
      <style dangerouslySetInnerHTML={{
        __html: `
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
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">INVOICE</h1>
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
            <h3 className="mb-3 border-b border-gray-200 pb-2 font-semibold text-gray-900">Billed To:</h3>
            <p className="text-sm leading-relaxed text-gray-700">
              <strong>{order.firstName} {order.lastName}</strong><br />
              {order.address1}{order.address2 ? <><br />{order.address2}</> : ""}<br />
              {order.city}, {order.state} {order.postalCode}<br />
              {order.country}<br />
              {order.email}
            </p>
          </div>
          <div>
            <h3 className="mb-3 border-b border-gray-200 pb-2 font-semibold text-gray-900">Payment Info:</h3>
            <p className="text-sm leading-relaxed text-gray-700">
              Status: <strong className="uppercase">{order.paymentStatus}</strong><br />
              Method: {saleTx ? `${saleTx.provider} (${saleTx.cardBrand} •••• ${saleTx.last4})` : "Card"}<br />
              Amount Paid: {formatMoney(order.totalCents)}
            </p>
          </div>
        </div>

        <table className="mb-10 w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-gray-300">
              <th className="py-3 font-semibold text-gray-900">Item</th>
              <th className="py-3 font-semibold text-gray-900">SKU</th>
              <th className="py-3 text-center font-semibold text-gray-900">Qty</th>
              <th className="py-3 text-right font-semibold text-gray-900">Unit Price</th>
              <th className="py-3 text-right font-semibold text-gray-900">Total</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-gray-100">
                <td className="py-4">
                  <p className="font-medium text-gray-900">{item.title}</p>
                  {item.variantTitle ? <p className="mt-1 text-xs text-gray-500">{item.variantTitle}</p> : null}
                </td>
                <td className="py-4 text-gray-500">{item.sku}</td>
                <td className="py-4 text-center">{item.quantity}</td>
                <td className="py-4 text-right text-gray-700">{formatMoney(item.unitPriceCents)}</td>
                <td className="py-4 text-right font-medium text-gray-900">{formatMoney(item.totalCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="ml-auto w-full max-w-sm text-sm">
          <div className="flex justify-between border-b border-gray-100 py-2">
            <span className="text-gray-600">Subtotal</span>
            <span className="font-medium text-gray-900">{formatMoney(order.subtotalCents)}</span>
          </div>
          {order.discountCents > 0 ? (
            <div className="flex justify-between border-b border-gray-100 py-2 text-green-600">
              <span>Discount ({order.discountCode})</span>
              <span>-{formatMoney(order.discountCents)}</span>
            </div>
          ) : null}
          <div className="flex justify-between border-b border-gray-100 py-2">
            <span className="text-gray-600">Shipping ({order.shippingMethod})</span>
            <span className="font-medium text-gray-900">{order.shippingCents > 0 ? formatMoney(order.shippingCents) : "Free"}</span>
          </div>
          <div className="flex justify-between border-b border-gray-100 py-2">
            <span className="text-gray-600">Tax</span>
            <span className="font-medium text-gray-900">{formatMoney(order.taxCents)}</span>
          </div>
          <div className="mt-2 flex justify-between py-4">
            <span className="text-base font-bold text-gray-900">Total</span>
            <span className="text-xl font-bold text-gray-900">{formatMoney(order.totalCents)}</span>
          </div>
        </div>

        <div className="mt-16 border-t border-gray-200 pt-8 text-center text-sm text-gray-500">
          <p>Thank you for shopping with {storeName}!</p>
          <p>If you have any questions about this invoice, please contact {storeEmail}</p>

          <PrintButton label="Print Invoice" />
        </div>
      </div>
    </div>
  );
}
