import type { Metadata } from "next";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { addresses, settings, shippingRates, shippingZones, taxRegions } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { computeTotals, DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS, findDiscount, getCartLines, getExistingCart } from "@/lib/cart";
import { CheckoutClient } from "@/components/store/checkout-client";

export const metadata: Metadata = {
  title: "Checkout",
  description: "Secure checkout at SJ Golf Store.",
  robots: { index: false, follow: false },
};

export default async function CheckoutPage() {
  const cart = await getExistingCart();
  const lines = cart ? await getCartLines(cart.id) : [];
  const totals = cart
    ? await computeTotals({ lines, discountCode: cart.discountCode })
    : {
        subtotalCents: 0,
        discountCents: 0,
        shippingCents: 0,
        taxCents: 0,
        taxRateBps: 700,
        totalCents: 0,
        itemCount: 0,
        discountCode: "",
        discountLabel: "",
        freeShippingThresholdCents: DEFAULT_FREE_SHIPPING_THRESHOLD_CENTS,
        shippingLabel: "Standard Shipping",
      };

  const [zoneRows, rateRows, taxRows, settingRows, user, discountRow] = await Promise.all([
    db.select().from(shippingZones).where(eq(shippingZones.isActive, true)),
    db.select().from(shippingRates).where(eq(shippingRates.isActive, true)),
    db.select().from(taxRegions).where(eq(taxRegions.isActive, true)),
    db.select().from(settings),
    getCurrentUser(),
    cart?.discountCode ? findDiscount(cart.discountCode) : Promise.resolve(null),
  ]);

  const userAddresses = user
    ? await db.select().from(addresses).where(eq(addresses.userId, user.id)).orderBy(desc(addresses.isDefault), desc(addresses.id))
    : [];

  const guestSetting = settingRows.find((s) => s.key === "guest_checkout")?.value;
  const guestCheckoutAllowed = guestSetting !== "false";

  return (
    <CheckoutClient
      lines={lines.map((l) => ({
        id: l.id,
        title: l.title,
        variantTitle: l.variantTitle,
        slug: l.slug,
        imageUrl: l.imageUrl,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        lineTotalCents: l.lineTotalCents,
      }))}
      zones={zoneRows.map((z) => ({ id: z.id, name: z.name, countries: z.countries }))}
      rates={rateRows.map((r) => ({
        id: r.id,
        zoneId: r.zoneId,
        name: r.name,
        description: r.description,
        type: r.type,
        priceCents: r.priceCents,
        freeOverCents: r.freeOverCents,
        transitDays: r.transitDays,
      }))}
      taxRegions={taxRows.map((t) => ({ region: t.region, rateBps: t.rateBps }))}
      freeShippingThresholdCents={totals.freeShippingThresholdCents}
      hasFreeShippingDiscount={discountRow?.type === "free_shipping" && Boolean(totals.discountCode)}
      initialTotals={totals}
      user={user ? { email: user.email, firstName: user.firstName, lastName: user.lastName } : null}
      guestCheckoutAllowed={guestCheckoutAllowed}
      addresses={userAddresses.map((a) => ({
        id: a.id,
        label: a.label,
        firstName: a.firstName,
        lastName: a.lastName,
        address1: a.address1,
        address2: a.address2,
        city: a.city,
        state: a.state,
        postalCode: a.postalCode,
        country: a.country,
        phone: a.phone,
      }))}
      initialDiscount={totals.discountCode}
    />
  );
}
