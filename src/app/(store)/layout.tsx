import type { ReactNode } from "react";
import { getCurrentUser } from "@/lib/auth";
import { getCategories } from "@/lib/catalog";
import { computeTotals, DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS, DEFAULT_TAX_RATE_BPS, findDiscount, getCartLines, getExistingCart } from "@/lib/cart";
import { getSettingsMap } from "@/lib/settings";
import { ensureSeeded } from "@/db/seed";
import { CartProvider } from "@/components/store/cart-provider";
import { Header } from "@/components/store/header";
import { Footer } from "@/components/store/footer";

export const dynamic = "force-dynamic";

export default async function StoreLayout({ children }: { children: ReactNode }) {
  await ensureSeeded();
  const [categories, user, cart, settingMap] = await Promise.all([
    getCategories(),
    getCurrentUser(),
    getExistingCart(),
    getSettingsMap(),
  ]);
  const [lines, discountRow] = cart
    ? await Promise.all([
        getCartLines(cart.id),
        cart.discountCode ? findDiscount(cart.discountCode) : Promise.resolve(null),
      ])
    : [[], null];
  const freeThresholdParsed = Number(settingMap.free_shipping_threshold);
  const fallbackThreshold =
    Number.isFinite(freeThresholdParsed) && freeThresholdParsed >= 0
      ? freeThresholdParsed
      : DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS;
  const totals = cart
    ? await computeTotals({ lines, discountCode: cart.discountCode, discount: discountRow })
    : {
        subtotalCents: 0,
        discountCents: 0,
        shippingCents: 0,
        taxCents: 0,
        taxRateBps: DEFAULT_TAX_RATE_BPS,
        totalCents: 0,
        itemCount: 0,
        discountCode: "",
        discountLabel: "",
        freeShippingThresholdCents: fallbackThreshold,
        shippingLabel: "Standard Shipping",
      };

  const storePhone = settingMap.store_phone || "(407) 555-0100";
  const storeEmail = settingMap.store_email || "support@sjgolfstore.com";
  const storeAddress = settingMap.store_address || "2100 Magnum Ave, Suite 120, Orlando, FL 32809";

  return (
    <CartProvider
      lines={lines.map((l) => ({
        id: l.id,
        title: l.title,
        variantTitle: l.variantTitle,
        slug: l.slug,
        imageUrl: l.imageUrl,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        lineTotalCents: l.lineTotalCents,
        inventoryQty: l.inventoryQty,
        allowBackorder: l.allowBackorder,
      }))}
      totals={{
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        itemCount: totals.itemCount,
        discountCode: totals.discountCode,
        discountLabel: totals.discountLabel,
        freeShippingThresholdCents: totals.freeShippingThresholdCents,
        hasFreeShippingDiscount: discountRow?.type === "free_shipping" && Boolean(totals.discountCode),
      }}
    >
      <Header
        categories={categories.map((c) => ({ slug: c.slug, name: c.name, tagline: c.tagline }))}
        cartCount={totals.itemCount}
        isLoggedIn={Boolean(user)}
        isAdmin={user?.role === "admin" || user?.role === "staff"}
        firstName={user?.firstName ?? ""}
        storePhone={storePhone}
        freeShippingThresholdCents={totals.freeShippingThresholdCents}
      />
      <main className="min-h-[60vh]">{children}</main>
      <Footer
        categories={categories.map((c) => ({ slug: c.slug, name: c.name }))}
        storeEmail={storeEmail}
        storePhone={storePhone}
        storeAddress={storeAddress}
      />
    </CartProvider>
  );
}
