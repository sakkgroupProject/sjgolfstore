"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  changePasswordAction,
  saveAddressAction,
  signOutEverywhereAction,
  updateProfileAction,
  type FormState,
} from "@/app/actions/auth";
import { STATES } from "@/lib/format";

const IDLE: FormState = { ok: false, message: "" };

function Notice({ state }: { state: FormState }) {
  if (!state.message) return null;
  return (
    <p
      role="status"
      className={`px-3 py-2 text-sm ${state.ok ? "bg-forest/10 text-forest" : "bg-red-50 text-red-700"}`}
    >
      {state.message}
    </p>
  );
}

function Err({ state, name }: { state: FormState; name: string }) {
  const message = state.errors?.[name];
  return message ? <p className="mt-1 text-xs text-red-600">{message}</p> : null;
}

export function ProfileForm({
  user,
}: {
  user: { firstName: string; lastName: string; phone: string; email: string; acceptsMarketing: boolean };
}) {
  const [state, action, pending] = useActionState(updateProfileAction, IDLE);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label mb-2 block" htmlFor="prof-first">First name</label>
          <input id="prof-first" name="firstName" defaultValue={user.firstName} autoComplete="given-name" required maxLength={60} className="field" />
          <Err state={state} name="firstName" />
        </div>
        <div>
          <label className="label mb-2 block" htmlFor="prof-last">Last name</label>
          <input id="prof-last" name="lastName" defaultValue={user.lastName} autoComplete="family-name" required maxLength={60} className="field" />
          <Err state={state} name="lastName" />
        </div>
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="prof-email">Email</label>
        <input id="prof-email" defaultValue={user.email} disabled className="field bg-paper text-ink-soft" />
        <p className="mt-1 text-xs text-ink-soft">Contact support to change the email on your account.</p>
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="prof-phone">Phone</label>
        <input id="prof-phone" name="phone" defaultValue={user.phone} autoComplete="tel" className="field" />
        <Err state={state} name="phone" />
      </div>
      <label className="flex items-start gap-2.5 text-sm text-ink-soft">
        <input type="checkbox" name="acceptsMarketing" defaultChecked={user.acceptsMarketing} className="mt-0.5 size-4 accent-[#14392c]" />
        Send me new gear, offers and store news
      </label>
      <Notice state={state} />
      <button disabled={pending} className="btn btn-primary">
        {pending ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, IDLE);
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label mb-2 block" htmlFor="pw-current">Current password</label>
        <input id="pw-current" name="current" type="password" autoComplete="current-password" className="field" required />
        <Err state={state} name="current" />
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="pw-next">New password</label>
        <input id="pw-next" name="next" type="password" autoComplete="new-password" className="field" required minLength={8} maxLength={200} />
        <Err state={state} name="next" />
      </div>
      <p className="text-xs text-ink-soft">
        Use 8+ chars with a letter, a number, and an uppercase letter, symbol, or 12+ characters. Changing your password signs out every other device.
      </p>
      <Notice state={state} />
      <button disabled={pending} className="btn btn-outline">
        {pending ? "Updating…" : "Change password"}
      </button>
    </form>
  );
}

export function AddressForm() {
  const [state, action, pending] = useActionState(saveAddressAction, IDLE);
  const [country, setCountry] = useState("United States");

  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="label mb-2 block" htmlFor="addr-label">Label</label>
        <input id="addr-label" name="label" defaultValue="Home" className="field" maxLength={40} required />
        <Err state={state} name="label" />
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="addr-phone">Phone</label>
        <input id="addr-phone" name="phone" autoComplete="tel" className="field" />
        <Err state={state} name="phone" />
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="addr-first">First name</label>
        <input id="addr-first" name="firstName" autoComplete="given-name" className="field" required maxLength={60} />
        <Err state={state} name="firstName" />
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="addr-last">Last name</label>
        <input id="addr-last" name="lastName" autoComplete="family-name" className="field" required maxLength={60} />
        <Err state={state} name="lastName" />
      </div>
      <div className="sm:col-span-2">
        <label className="label mb-2 block" htmlFor="addr-line1">Street address</label>
        <input id="addr-line1" name="address1" autoComplete="address-line1" className="field" required maxLength={160} />
        <Err state={state} name="address1" />
      </div>
      <div className="sm:col-span-2">
        <label className="label mb-2 block" htmlFor="addr-line2">Apartment, suite (optional)</label>
        <input id="addr-line2" name="address2" autoComplete="address-line2" className="field" maxLength={160} />
        <Err state={state} name="address2" />
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="addr-city">City</label>
        <input id="addr-city" name="city" autoComplete="address-level2" className="field" required maxLength={80} />
        <Err state={state} name="city" />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label mb-2 block" htmlFor="addr-state">
            {country === "United States" ? "State" : "State / Province"}
          </label>
          {country === "United States" ? (
            <select id="addr-state" name="state" className="field" defaultValue="FL">
              {STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          ) : (
            <input id="addr-state" name="state" autoComplete="address-level1" className="field" required maxLength={60} placeholder="Province / Region" />
          )}
          <Err state={state} name="state" />
        </div>
        <div>
          <label className="label mb-2 block" htmlFor="addr-zip">ZIP / Postal code</label>
          <input id="addr-zip" name="postalCode" autoComplete="postal-code" className="field" required maxLength={16} />
          <Err state={state} name="postalCode" />
        </div>
      </div>
      <div className="sm:col-span-2">
        <label className="label mb-2 block" htmlFor="addr-country">Country</label>
        <select
          id="addr-country"
          name="country"
          className="field"
          value={country}
          onChange={(e) => setCountry(e.target.value)}
        >
          {["United States", "Canada", "United Kingdom", "Australia", "Germany", "Japan"].map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <Err state={state} name="country" />
      </div>
      <label className="flex items-center gap-2.5 text-sm text-ink-soft sm:col-span-2">
        <input type="checkbox" name="isDefault" className="size-4 accent-[#14392c]" /> Set as default address
      </label>
      <div className="sm:col-span-2">
        <Notice state={state} />
      </div>
      <button disabled={pending} className="btn btn-primary sm:col-span-2">
        {pending ? "Saving…" : "Save address"}
      </button>
    </form>
  );
}

export function TrackOrderForm({ defaults }: { defaults?: { number?: string; email?: string } }) {
  return (
    <form action="/track-order" className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="label mb-2 block" htmlFor="track-number">Order number</label>
        <input id="track-number" name="number" defaultValue={defaults?.number ?? ""} className="field" placeholder="SJ10255" required />
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="track-email">Email</label>
        <input id="track-email" name="email" type="email" autoComplete="email" defaultValue={defaults?.email ?? ""} className="field" placeholder="you@example.com" required />
      </div>
      <button className="btn btn-primary sm:col-span-2 sm:w-auto sm:px-10">Track Order</button>
    </form>
  );
}

function SignOutSubmit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn btn-outline">
      {pending ? "Signing out…" : "Sign out of all devices"}
    </button>
  );
}

export function SignOutEverywhereButton() {
  return (
    <form action={signOutEverywhereAction}>
      <SignOutSubmit />
    </form>
  );
}
