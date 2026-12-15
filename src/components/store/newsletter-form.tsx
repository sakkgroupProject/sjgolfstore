"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { subscribeAction } from "@/app/actions/marketing";

export function NewsletterForm({ source = "footer", variant = "dark" }: { source?: string; variant?: "dark" | "light" }) {
  const [state, action, pending] = useActionState(subscribeAction, null);
  const [email, setEmail] = useState("");
  const dark = variant === "dark";

  return (
    <div>
      <form action={action} className="flex flex-col gap-2 sm:flex-row">
        <input type="hidden" name="source" value={source} />
        <input
          name="email"
          type="email"
          required
          aria-label="Email address"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Enter your email"
          className={`flex-1 border px-4 py-3.5 text-sm outline-none transition ${
            dark
              ? "border-white/25 bg-transparent text-white placeholder:text-white/50 focus:border-white"
              : "border-line bg-white text-ink placeholder:text-moss focus:border-forest"
          }`}
        />
        <button
          type="submit"
          disabled={pending}
          className={`btn ${dark ? "bg-white text-forest hover:bg-paper-warm" : "btn-primary"} shrink-0`}
        >
          {pending ? "…" : "Subscribe"}
        </button>
      </form>
      {state ? (
        <p className={`mt-3 text-sm ${state.ok ? (dark ? "text-sand" : "text-forest") : (dark ? "text-red-200" : "text-red-600")}`}>
          {state.message}
        </p>
      ) : (
        <p className={`mt-3 text-xs ${dark ? "text-white/50" : "text-ink-soft"}`}>
          We send one email a week. Unsubscribe any time. See our{" "}
          <Link href="/privacy-policy" className="underline underline-offset-2 hover:opacity-80">
            Privacy Policy
          </Link>
          .
        </p>
      )}
    </div>
  );
}
