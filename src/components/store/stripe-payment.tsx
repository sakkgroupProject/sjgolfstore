"use client";

import { useState } from "react";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import type { Stripe } from "@stripe/stripe-js";
import { formatMoney } from "@/lib/format";

function StripePaymentForm({
  totalCents,
  onSuccess,
  onError,
  isPending,
  setIsPending,
}: {
  totalCents: number;
  onSuccess: (paymentIntentId: string) => Promise<void>;
  onError: (msg: string) => void;
  isPending: boolean;
  setIsPending: (pending: boolean) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [localError, setLocalError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || isPending) return;

    setIsPending(true);
    setLocalError("");

    try {
      const returnUrl = `${window.location.origin}/checkout/confirmation`;
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: returnUrl,
        },
        redirect: "if_required",
      });

      if (error) {
        const msg = error.message || "Payment confirmation failed.";
        setLocalError(msg);
        onError(msg);
        setIsPending(false);
        return;
      }

      if (paymentIntent && paymentIntent.status === "succeeded") {
        await onSuccess(paymentIntent.id);
      } else if (paymentIntent && paymentIntent.status === "processing") {
        const msg = "Your payment is processing. You will receive an order confirmation once it settles.";
        setLocalError(msg);
        onError(msg);
        setIsPending(false);
      } else {
        setLocalError("Payment requires additional verification. Please try again.");
        setIsPending(false);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "An unexpected error occurred.";
      setLocalError(msg);
      onError(msg);
      setIsPending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <PaymentElement
        options={{
          layout: "tabs",
        }}
      />
      {localError ? (
        <p className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {localError}
        </p>
      ) : null}
      <div className="flex items-center justify-end">
        <button
          type="submit"
          disabled={!stripe || isPending}
          className="btn btn-primary px-8"
        >
          {isPending ? "Processing…" : `Pay ${formatMoney(totalCents)}`}
        </button>
      </div>
    </form>
  );
}

export function StripePaymentWrapper({
  stripePromise,
  clientSecret,
  totalCents,
  onSuccess,
  onError,
  isPending,
  setIsPending,
}: {
  stripePromise: Promise<Stripe | null>;
  clientSecret: string;
  totalCents: number;
  onSuccess: (paymentIntentId: string) => Promise<void>;
  onError: (msg: string) => void;
  isPending: boolean;
  setIsPending: (pending: boolean) => void;
}) {
  return (
    <Elements
      stripe={stripePromise}
      options={{
        clientSecret,
        appearance: {
          theme: "stripe",
          variables: {
            colorPrimary: "#14392c",
            colorBackground: "#ffffff",
            colorText: "#1b211d",
            colorDanger: "#b91c1c",
            fontFamily: "inherit",
            spacingUnit: "4px",
            borderRadius: "4px",
          },
        },
      }}
    >
      <StripePaymentForm
        totalCents={totalCents}
        onSuccess={onSuccess}
        onError={onError}
        isPending={isPending}
        setIsPending={setIsPending}
      />
    </Elements>
  );
}
