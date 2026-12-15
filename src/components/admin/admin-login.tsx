"use client";

import Link from "next/link";
import Image from "next/image";
import { useActionState } from "react";
import { loginAction } from "@/app/actions/auth";

const showDemoHints = process.env.NODE_ENV !== "production";

export function AdminLogin({ signedIn, email }: { signedIn: boolean; email?: string }) {
  const [state, action, pending] = useActionState(loginAction, { ok: false, message: "" });

  return (
    <div className="grid min-h-screen place-items-center bg-forest-dark px-4 py-16">
      <div className="w-full max-w-sm">
        <div className="mb-2 flex items-center gap-3.5 text-white">
          <Image src="/sjgolfstore-logo.png" alt="SJ Golf Logo" width={44} height={44} className="h-11 w-auto object-contain brightness-0 invert" />
          <span className="leading-none">
            <span className="block text-[1rem] font-bold uppercase tracking-[0.2em] text-white">SJ Golf</span>
            <span className="mt-1 block text-[0.65rem] font-semibold uppercase tracking-[0.35em] text-sand/90">Admin Console</span>
          </span>
        </div>

        <div className="mt-8 rounded-sm border border-white/15 bg-white p-6">
          <h1 className="text-lg font-bold">Restricted access</h1>
          <p className="mt-1 text-xs text-ink-soft">
            This area requires a store administrator account. All actions are recorded in the audit log.
          </p>

          {signedIn ? (
            <div className="mt-5 border border-[#b45309]/25 bg-[#b45309]/10 px-3 py-2.5 text-xs text-[#92400e]">
              You are signed in as <strong>{email}</strong>, which does not have admin permissions.
            </div>
          ) : null}

          <form action={action} className="mt-5 space-y-4">
            <input type="hidden" name="redirectTo" value="/admin/dashboard" />
            <div>
              <label htmlFor="admin-email" className="mb-1.5 block text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-ink-soft">
                Email
              </label>
              <input id="admin-email" name="email" type="email" required autoComplete="email" className="field" placeholder="admin@sjgolfstore.com" />
            </div>
            <div>
              <label htmlFor="admin-password" className="mb-1.5 block text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-ink-soft">
                Password
              </label>
              <input id="admin-password" name="password" type="password" required autoComplete="current-password" className="field" placeholder="••••••••" />
            </div>
            {state && !state.ok && state.message ? (
              <p className="bg-red-50 px-3 py-2 text-xs text-red-700">{state.message}</p>
            ) : null}
            <button type="submit" disabled={pending} className="btn btn-primary w-full">
              {pending ? "Verifying…" : "Sign in to admin"}
            </button>
          </form>

          <div className="mt-5 border-t border-[#eef1ee] pt-4 text-[0.7rem] leading-relaxed text-ink-soft">
            {showDemoHints ? (
              <p className="mb-2">Demo admin email: admin@sjgolfstore.com (see seed.ts for local setup)</p>
            ) : null}
            <p>
              <Link href="/" className="underline decoration-line underline-offset-4">
                ← Return to storefront
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
