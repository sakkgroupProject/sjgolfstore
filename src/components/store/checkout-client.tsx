"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { LockKeyhole, RotateCcw } from "lucide-react";
import {
  placeOrderAction,
  placeFreeOrderAction,
  createPaymentIntentAction,
  placeStripeOrderAction,
  type CheckoutPayload,
} from "@/app/actions/checkout";
import { applyDiscountAction, removeDiscountAction } from "@/app/actions/cart";
import { formatMoney, STATES } from "@/lib/format";
import { getStripe } from "@/lib/stripe-client";
import { StripePaymentWrapper } from "@/components/store/stripe-payment";

export type CheckoutLine = {
  id: number;
  title: string;
  variantTitle: string;
  slug: string;
  imageUrl: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
};

export type Zone = { id: number; name: string; countries: string[] };
export type Rate = {
  id: number;
  zoneId: number;
  name: string;
  description: string;
  type: string;
  priceCents: number;
  freeOverCents: number | null;
  transitDays: string;
};

export function CheckoutClient({
  lines,
  zones,
  rates,
  taxRegions,
  freeShippingThresholdCents,
  hasFreeShippingDiscount,
  initialTotals,
  user,
  guestCheckoutAllowed,
  addresses,
  initialDiscount,
}: {
  lines: CheckoutLine[];
  zones: Zone[];
  rates: Rate[];
  taxRegions: { region: string; rateBps: number }[];
  freeShippingThresholdCents: number;
  hasFreeShippingDiscount: boolean;
  initialTotals: {
    subtotalCents: number;
    discountCents: number;
    shippingCents: number;
    taxCents: number;
    totalCents: number;
    itemCount: number;
  };
  user: { email: string; firstName: string; lastName: string } | null;
  guestCheckoutAllowed: boolean;
  addresses: {
    id: number;
    label: string;
    firstName: string;
    lastName: string;
    address1: string;
    address2: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    phone: string;
  }[];
  initialDiscount: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [discountCode, setDiscountCode] = useState(initialDiscount);
  const [discountMsg, setDiscountMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [stripePromise] = useState(() => getStripe());
  const [stripeClientSecret, setStripeClientSecret] = useState<string | null>(null);
  const [stripePaymentIntentId, setStripePaymentIntentId] = useState<string | null>(null);
  const [stripeIntentLoading, setStripeIntentLoading] = useState(false);
  const [isStripeConfigured, setIsStripeConfigured] = useState(false);

  const [form, setForm] = useState({
    email: user?.email ?? "",
    phone: addresses[0]?.phone ?? "",
    firstName: user?.firstName ?? addresses[0]?.firstName ?? "",
    lastName: user?.lastName ?? addresses[0]?.lastName ?? "",
    address1: addresses[0]?.address1 ?? "",
    address2: addresses[0]?.address2 ?? "",
    city: addresses[0]?.city ?? "",
    state: addresses[0]?.state ?? "FL",
    postalCode: addresses[0]?.postalCode ?? "",
    country: addresses[0]?.country || "United States",
    cardName: user ? `${user.firstName} ${user.lastName}`.trim() : "",
    cardNumber: "",
    cardExpiry: "",
    cardCvc: "",
    notes: "",
    createAccount: false,
  });

  const availableRates = useMemo(() => {
    const matchedZone = zones.find((z) => z.countries.includes(form.country)) ?? zones[0];
    if (!matchedZone) return rates;
    const zoneRates = rates.filter((r) => r.zoneId === matchedZone.id);
    return zoneRates.length ? zoneRates : rates;
  }, [zones, rates, form.country]);

  const [selectedRateId, setSelectedRateId] = useState<number>(availableRates[0]?.id ?? 0);
  const effectiveRateId = availableRates.some((r) => r.id === selectedRateId)
    ? selectedRateId
    : (availableRates[0]?.id ?? 0);
  const selectedRate = availableRates.find((r) => r.id === effectiveRateId) ?? availableRates[0];

  const isRateFree = (r: Rate) => {
    if (hasFreeShippingDiscount) return true;
    const freeOver = r.freeOverCents ?? (r.type === "price" ? freeShippingThresholdCents : null);
    return r.type === "price" && freeOver !== null && initialTotals.subtotalCents >= freeOver;
  };

  const shipping = selectedRate ? (isRateFree(selectedRate) ? 0 : selectedRate.priceCents) : initialTotals.shippingCents;
  const discount = initialTotals.discountCents;
  const matchedTaxRegion = taxRegions.find((t) => t.region.toUpperCase() === form.state.trim().toUpperCase());
  const taxRateBps = matchedTaxRegion?.rateBps ?? 700;
  const taxable = Math.max(initialTotals.subtotalCents - discount, 0);
  const tax = Math.round((taxable * taxRateBps) / 10000);
  const total = Math.max(taxable + shipping + tax, 0);

  const set = (key: keyof typeof form, value: string | boolean) => setForm((f) => ({ ...f, [key]: value }));
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim());
  const validPhone =
    /^\+?[0-9().\s-]+$/.test(form.phone.trim()) &&
    form.phone.replace(/\D/g, "").length >= 7 &&
    form.phone.replace(/\D/g, "").length <= 15;

  const stepValid = (n: number) => {
    if (n === 1) {
      return Boolean(
        validEmail &&
          validPhone &&
          form.firstName.trim() &&
          form.lastName.trim() &&
          form.address1.trim() &&
          form.city.trim() &&
          form.state.trim() &&
          form.postalCode.trim(),
      );
    }
    if (n === 2) return Boolean(effectiveRateId);
    return Boolean(
      form.cardName.trim() &&
        form.cardNumber.replace(/\D/g, "").length >= 13 &&
        /^\d{2}\s?\/\s?\d{2}$/.test(form.cardExpiry) &&
        /^\d{3,4}$/.test(form.cardCvc),
    );
  };

  const initOrUpdatePaymentIntent = async (targetStep = 3) => {
    if (!stepValid(1) || !stepValid(2)) {
      setError("Please complete your contact, shipping address, and shipping method first.");
      return;
    }
    setStep(targetStep);
    setStripeIntentLoading(true);
    setError("");
    try {
      const res = await createPaymentIntentAction({
        shippingRateId: effectiveRateId,
        state: form.state,
        country: form.country,
        email: form.email,
        phone: form.phone,
        firstName: form.firstName,
        lastName: form.lastName,
        address1: form.address1,
        address2: form.address2,
        city: form.city,
        postalCode: form.postalCode,
        notes: form.notes,
        paymentIntentId: stripePaymentIntentId,
      });
      setIsStripeConfigured(res.isConfigured);
      if (!res.ok) {
        setError(res.error ?? "Unable to initialize checkout.");
      } else {
        if (res.clientSecret) setStripeClientSecret(res.clientSecret);
        if (res.paymentIntentId) setStripePaymentIntentId(res.paymentIntentId);
      }
    } catch {
      setError("Unable to initialize payment gateway.");
    } finally {
      setStripeIntentLoading(false);
    }
  };

  const handleStripeSuccess = async (paymentIntentId: string) => {
    setPending(true);
    setError("");
    const res = await placeStripeOrderAction({
      paymentIntentId,
      email: form.email,
      phone: form.phone,
      firstName: form.firstName,
      lastName: form.lastName,
      address1: form.address1,
      address2: form.address2,
      city: form.city,
      state: form.state,
      postalCode: form.postalCode,
      country: form.country,
      shippingRateId: effectiveRateId,
      notes: form.notes,
      createAccount: form.createAccount,
    });
    setPending(false);
    if (res.ok && res.orderNumber) {
      const tokenParam = res.confirmationToken ? `&token=${encodeURIComponent(res.confirmationToken)}` : "";
      router.push(`/checkout/confirmation?number=${res.orderNumber}${tokenParam}`);
      return;
    }
    setError(res.error ?? "Failed to finalize order after payment.");
  };

  const submitFallback = async () => {
    if (!stepValid(3)) {
      setError("Please enter valid card details.");
      return;
    }
    setPending(true);
    setError("");
    const payload: CheckoutPayload = { ...form, shippingRateId: effectiveRateId };
    const res = await placeOrderAction(payload);
    setPending(false);
    if (res.ok && res.orderNumber) {
      const tokenParam = res.confirmationToken ? `&token=${encodeURIComponent(res.confirmationToken)}` : "";
      router.push(`/checkout/confirmation?number=${res.orderNumber}${tokenParam}`);
      return;
    }
    setError(res.error ?? "We could not complete your order. Please review your details.");
  };

  const submitFreeOrder = async () => {
    setPending(true);
    setError("");
    const res = await placeFreeOrderAction({
      email: form.email,
      phone: form.phone,
      firstName: form.firstName,
      lastName: form.lastName,
      address1: form.address1,
      address2: form.address2,
      city: form.city,
      state: form.state,
      postalCode: form.postalCode,
      country: form.country,
      shippingRateId: effectiveRateId,
      notes: form.notes,
      createAccount: form.createAccount,
    });
    setPending(false);
    if (res.ok && res.orderNumber) {
      const tokenParam = res.confirmationToken ? `&token=${encodeURIComponent(res.confirmationToken)}` : "";
      router.push(`/checkout/confirmation?number=${res.orderNumber}${tokenParam}`);
      return;
    }
    setError(res.error ?? "We could not complete your free order.");
  };

  if (!lines.length) {
    return (
      <div className="wrap flex flex-col items-center gap-4 py-24 text-center">
        <p className="eyebrow">Checkout</p>
        <h1 className="text-3xl">Your cart is empty</h1>
        <p className="max-w-sm text-sm text-ink-soft">Add equipment to your cart to continue to checkout.</p>
        <Link href="/shop" className="btn btn-primary mt-2">Continue shopping</Link>
      </div>
    );
  }

  if (!user && !guestCheckoutAllowed) {
    return (
      <div className="wrap flex flex-col items-center gap-4 py-24 text-center">
        <p className="eyebrow">Checkout</p>
        <h1 className="text-3xl">Sign in required</h1>
        <p className="max-w-md text-sm text-ink-soft">Please sign in to your account to complete checkout.</p>
        <Link href="/account/login?next=/checkout" className="btn btn-primary mt-2">Sign in to continue</Link>
      </div>
    );
  }

  return (
    <div className="wrap grid gap-12 py-10 lg:grid-cols-[1.35fr_1fr] lg:py-16">
      <div>
        <ol className="mb-10 flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.7rem] uppercase tracking-[0.16em]">
          {["Customer information", "Shipping method", "Payment"].map((label, i) => {
            const n = i + 1;
            const canClick = n === 1 || (n === 2 && stepValid(1)) || (n === 3 && stepValid(1) && stepValid(2));
            return (
              <li key={label} className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!canClick}
                  onClick={() => (n === 3 ? initOrUpdatePaymentIntent(3) : setStep(n))}
                  className={`flex items-center gap-2 transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    step === n ? "text-ink" : step > n ? "text-forest" : "text-ink-soft"
                  }`}
                >
                  <span
                    className={`grid size-6 place-items-center rounded-full border text-[0.65rem] ${
                      step === n ? "border-forest bg-forest text-white" : step > n ? "border-forest text-forest" : "border-line"
                    }`}
                  >
                    {step > n ? "✓" : n}
                  </span>
                  {label}
                </button>
                {n < 3 ? <span className="text-line">—</span> : null}
              </li>
            );
          })}
        </ol>

        {step === 1 ? (
          <section className="space-y-8">
            <div>
              <h2 className="text-xl">Contact</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <input
                    className="field"
                    placeholder="Email"
                    type="email"
                    required
                    aria-invalid={form.email.length > 0 && !validEmail}
                    value={form.email}
                    onChange={(e) => set("email", e.target.value)}
                  />
                  {form.email.length > 0 && !validEmail ? <p className="mt-1 text-xs text-red-700">Enter a valid email address.</p> : null}
                </div>
                <div>
                  <input
                    className="field"
                    placeholder="Phone"
                    type="tel"
                    inputMode="tel"
                    required
                    aria-invalid={form.phone.length > 0 && !validPhone}
                    value={form.phone}
                    onChange={(e) => set("phone", e.target.value)}
                  />
                  {form.phone.length > 0 && !validPhone ? <p className="mt-1 text-xs text-red-700">Enter a valid phone number.</p> : null}
                </div>
              </div>
              {!user ? (
                <label className="mt-3 flex items-center gap-2 text-sm text-ink-soft">
                  <input
                    type="checkbox"
                    checked={form.createAccount}
                    onChange={(e) => set("createAccount", e.target.checked)}
                    className="size-4 accent-[#14392c]"
                  />
                  Email me order updates and new equipment releases
                </label>
              ) : null}
            </div>

            <div>
              <h2 className="text-xl">Shipping address</h2>
              {addresses.length ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {addresses.map((a) => (
                    <button
                      type="button"
                      key={a.id}
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          firstName: a.firstName || f.firstName,
                          lastName: a.lastName || f.lastName,
                          address1: a.address1,
                          address2: a.address2,
                          city: a.city,
                          state: a.state,
                          postalCode: a.postalCode,
                          country: a.country || f.country,
                          phone: a.phone || f.phone,
                        }))
                      }
                      className="chip hover:border-forest"
                    >
                      {a.label}: {a.city}, {a.state}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <input className="field" placeholder="First name" value={form.firstName} onChange={(e) => set("firstName", e.target.value)} />
                <input className="field" placeholder="Last name" value={form.lastName} onChange={(e) => set("lastName", e.target.value)} />
                <input className="field sm:col-span-2" placeholder="Street address" value={form.address1} onChange={(e) => set("address1", e.target.value)} />
                <input className="field sm:col-span-2" placeholder="Apartment, suite (optional)" value={form.address2} onChange={(e) => set("address2", e.target.value)} />
                <input className="field" placeholder="City" value={form.city} onChange={(e) => set("city", e.target.value)} />
                <div className="grid grid-cols-2 gap-3">
                  {form.country === "United States" ? (
                    <select className="field" value={form.state} onChange={(e) => set("state", e.target.value)}>
                      {STATES.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="field"
                      placeholder="State / Province"
                      value={form.state}
                      onChange={(e) => set("state", e.target.value)}
                    />
                  )}
                  <input className="field" placeholder="ZIP / Postal" value={form.postalCode} onChange={(e) => set("postalCode", e.target.value)} />
                </div>
                <select
                  className="field sm:col-span-2"
                  value={form.country}
                  onChange={(e) => {
                    const nextCountry = e.target.value;
                    setForm((f) => ({
                      ...f,
                      country: nextCountry,
                      state: nextCountry === "United States" && !STATES.includes(f.state) ? "FL" : nextCountry !== "United States" && STATES.includes(f.state) ? "" : f.state,
                    }));
                  }}
                >
                  {["United States", "Canada", "United Kingdom", "Australia", "Germany", "Japan"].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4">
              <Link href="/cart" className="text-xs uppercase tracking-[0.16em] text-ink-soft underline decoration-line underline-offset-4">
                ← Return to cart
              </Link>
              <button type="button" onClick={() => stepValid(1) && setStep(2)} disabled={!stepValid(1)} className="btn btn-primary">
                Continue to shipping
              </button>
            </div>
          </section>
        ) : null}

        {step === 2 ? (
          <section className="space-y-8">
            <div>
              <h2 className="text-xl">Shipping method</h2>
              <div className="mt-4 space-y-3">
                {availableRates.map((r) => {
                  const free = isRateFree(r);
                  return (
                    <label
                      key={r.id}
                      className={`flex cursor-pointer items-start justify-between gap-4 border p-4 transition ${
                        effectiveRateId === r.id ? "border-forest bg-paper" : "border-line hover:border-ink"
                      }`}
                    >
                      <span className="flex items-start gap-3">
                        <input
                          type="radio"
                          name="rate"
                          checked={effectiveRateId === r.id}
                          onChange={() => setSelectedRateId(r.id)}
                          className="mt-1 accent-[#14392c]"
                        />
                        <span>
                          <span className="block text-sm font-semibold">{r.name}</span>
                          <span className="block text-xs text-ink-soft">
                            {r.description} · {r.transitDays}
                          </span>
                        </span>
                      </span>
                      <span className="whitespace-nowrap text-sm font-semibold">{free ? "Free" : formatMoney(r.priceCents)}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <textarea
              className="field"
              rows={3}
              placeholder="Delivery notes (optional)"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
            <div className="flex items-center justify-between gap-4">
              <button type="button" onClick={() => setStep(1)} className="text-xs uppercase tracking-[0.16em] text-ink-soft underline decoration-line underline-offset-4">
                ← Back to information
              </button>
              <button type="button" onClick={() => initOrUpdatePaymentIntent(3)} className="btn btn-primary">
                Continue to payment
              </button>
            </div>
          </section>
        ) : null}

        {step === 3 ? (
          <section className="space-y-8">
            {stripeIntentLoading ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="size-8 animate-spin rounded-full border-2 border-forest border-t-transparent" />
                <p className="mt-4 text-sm font-medium text-ink-soft">Initializing secure Stripe checkout…</p>
              </div>
            ) : total === 0 ? (
              <div className="space-y-6">
                <div className="rounded-sm border border-emerald-800/20 bg-emerald-50/60 p-5">
                  <h2 className="text-lg font-medium text-forest">No payment required</h2>
                  <p className="mt-1 text-sm text-ink-soft">
                    Your discount covers the entire order total ({formatMoney(0)}). Confirm below to place your order.
                  </p>
                </div>
                {error ? <p className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}
                <div className="flex items-center justify-between gap-4">
                  <button type="button" onClick={() => setStep(2)} className="text-xs uppercase tracking-[0.16em] text-ink-soft underline decoration-line underline-offset-4">
                    ← Back to shipping
                  </button>
                  <button type="button" onClick={submitFreeOrder} disabled={pending} className="btn btn-primary px-8">
                    {pending ? "Processing…" : "Complete free order"}
                  </button>
                </div>
              </div>
            ) : isStripeConfigured && stripeClientSecret && stripePromise ? (
              <div className="space-y-6">
                <div>
                  <div className="flex items-center gap-2">
                    <LockKeyhole className="size-4 text-forest" />
                    <h2 className="text-xl font-medium">Payment</h2>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">
                    All transactions are secure and encrypted by Stripe. Pay with credit card, debit card, Apple Pay, or Google Pay.
                  </p>
                </div>

                <StripePaymentWrapper
                  key={stripeClientSecret}
                  stripePromise={stripePromise}
                  clientSecret={stripeClientSecret}
                  totalCents={total}
                  onSuccess={handleStripeSuccess}
                  onError={(msg) => setError(msg)}
                  isPending={pending}
                  setIsPending={setPending}
                />

                {error ? <p className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}

                <div className="border-t border-line pt-4">
                  <button type="button" onClick={() => setStep(2)} className="text-xs uppercase tracking-[0.16em] text-ink-soft underline decoration-line underline-offset-4">
                    ← Back to shipping
                  </button>
                </div>
              </div>
            ) : isStripeConfigured ? (
              <div className="space-y-6">
                {error ? (
                  <p className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
                ) : (
                  <p className="border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    Unable to initialize payment form. Please check your shipping details or try again.
                  </p>
                )}
                <div className="flex items-center justify-between gap-4">
                  <button type="button" onClick={() => setStep(2)} className="text-xs uppercase tracking-[0.16em] text-ink-soft underline decoration-line underline-offset-4">
                    ← Back to shipping
                  </button>
                  <button type="button" onClick={() => initOrUpdatePaymentIntent(3)} className="btn btn-outline px-6">
                    Retry payment setup
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-6 rounded-sm border border-emerald-800/20 bg-emerald-50/60 p-4 text-xs text-emerald-900">
                  <p className="font-semibold text-forest flex items-center gap-1.5">
                    <LockKeyhole className="size-3.5" />
                    Stripe Integration Ready
                  </p>
                  <p className="mt-1 text-ink-soft leading-relaxed">
                    Add <code>STRIPE_SECRET_KEY</code> and <code>NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY</code> in <code>.env</code> to activate live Stripe payment methods. Until then, the built-in test gateway is active.
                  </p>
                </div>

                <div>
                  <h2 className="text-xl">Payment Details</h2>
                  <p className="mt-1 text-xs text-ink-soft">
                    Test payment gateway (valid Luhn card number; cards ending in 0000 decline).
                  </p>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <input className="field sm:col-span-2" placeholder="Name on card" value={form.cardName} onChange={(e) => set("cardName", e.target.value)} />
                    <input className="field sm:col-span-2" placeholder="Card number" inputMode="numeric" value={form.cardNumber} onChange={(e) => set("cardNumber", e.target.value)} />
                    <input className="field" placeholder="MM/YY" value={form.cardExpiry} onChange={(e) => set("cardExpiry", e.target.value)} />
                    <input className="field" placeholder="Security code" inputMode="numeric" value={form.cardCvc} onChange={(e) => set("cardCvc", e.target.value)} />
                  </div>
                </div>

                {error ? <p className="mt-4 border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}

                <div className="mt-6 flex items-center justify-between gap-4">
                  <button type="button" onClick={() => setStep(2)} className="text-xs uppercase tracking-[0.16em] text-ink-soft underline decoration-line underline-offset-4">
                    ← Back to shipping
                  </button>
                  <button type="button" onClick={submitFallback} disabled={pending} className="btn btn-primary px-8">
                    {pending ? "Processing…" : `Pay ${formatMoney(total)}`}
                  </button>
                </div>
              </div>
            )}
          </section>
        ) : null}
      </div>

      {/* ---------- order summary ---------- */}
      <aside className="lg:sticky lg:top-28 lg:self-start">
        <div className="card p-6">
          <h2 className="text-sm font-semibold uppercase tracking-[0.16em]">Order summary</h2>
          <ul className="mt-5 divide-y divide-line">
            {lines.map((l) => (
              <li key={l.id} className="flex gap-4 py-4">
                <span className="relative size-16 shrink-0 bg-paper-warm">
                  {l.imageUrl ? <Image src={l.imageUrl} alt={l.title} fill sizes="64px" className="object-contain p-1" /> : null}
                  <span className="absolute -right-2 -top-2 grid size-5 place-items-center rounded-full bg-ink text-[0.6rem] font-semibold text-white">
                    {l.quantity}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{l.title}</span>
                  <span className="block text-xs uppercase tracking-wider text-ink-soft">{l.variantTitle}</span>
                </span>
                <span className="text-sm font-semibold">{formatMoney(l.lineTotalCents)}</span>
              </li>
            ))}
          </ul>

          <div className="mt-4 border-t border-line pt-4">
            {initialDiscount ? (
              <div className="flex items-center justify-between gap-3">
                <span className="chip border-forest text-forest">{initialDiscount}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await removeDiscountAction();
                    setDiscountCode("");
                    setDiscountMsg(null);
                    router.refresh();
                    if (step === 3) await initOrUpdatePaymentIntent(3);
                  }}
                  className="text-[0.7rem] uppercase tracking-widest text-ink-soft underline decoration-line underline-offset-4"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  className="field py-2.5 text-sm"
                  placeholder="Discount code"
                  value={discountCode}
                  onChange={(e) => setDiscountCode(e.target.value.toUpperCase())}
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await applyDiscountAction(discountCode);
                    setDiscountMsg({
                      ok: res.ok,
                      text: res.ok ? `${res.code} applied` : res.error,
                    });
                    router.refresh();
                    if (res.ok && step === 3) await initOrUpdatePaymentIntent(3);
                  }}
                  className="btn btn-outline shrink-0 px-4 py-2.5"
                >
                  Apply
                </button>
              </div>
            )}
            {discountMsg ? (
              <p className={`mt-2 text-xs ${discountMsg.ok ? "text-forest" : "text-red-600"}`}>{discountMsg.text}</p>
            ) : null}
            <p className="mt-2 text-[0.7rem] text-ink-soft">Try WELCOME20, GOLF50 or FREESHIP</p>
          </div>

          <dl className="mt-5 space-y-2 border-t border-line pt-5 text-sm">
            <Row label="Subtotal" value={formatMoney(initialTotals.subtotalCents)} />
            {discount > 0 ? <Row label="Discount" value={`−${formatMoney(discount)}`} accent /> : null}
            <Row label="Shipping" value={shipping === 0 ? "Free" : formatMoney(shipping)} />
            <Row label="Estimated tax" value={formatMoney(tax)} />
            <div className="flex items-baseline justify-between border-t border-line pt-3">
              <dt className="text-base font-semibold">Total</dt>
              <dd className="text-xl font-semibold">{formatMoney(total)}</dd>
            </div>
          </dl>
        </div>

        <div className="mt-5 space-y-2 border border-line bg-paper p-5 text-xs text-ink-soft">
          <p className="flex items-center gap-2"><LockKeyhole size={16} strokeWidth={1.7} aria-hidden="true" /> Secure 256-bit SSL checkout</p>
          <p className="flex items-center gap-2"><ShippingIcon /> Free U.S. shipping on orders over {formatMoney(freeShippingThresholdCents)}</p>
          <p className="flex items-center gap-2"><RotateCcw size={16} strokeWidth={1.7} aria-hidden="true" /> 30-day returns on unused equipment</p>
        </div>
      </aside>
    </div>
  );
}

function ShippingIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><path d="M3 6h11v11H3zM14 10h4l3 3v4h-7z" /><circle cx="7" cy="19" r="1.5" /><circle cx="18" cy="19" r="1.5" /></svg>;
}

function Row({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-ink-soft">{label}</dt>
      <dd className={accent ? "text-forest" : ""}>{value}</dd>
    </div>
  );
}
