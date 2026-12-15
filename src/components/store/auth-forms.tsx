"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  loginAction,
  registerAction,
  requestPasswordResetAction,
  resetPasswordAction,
  type FormState,
} from "@/app/actions/auth";

const IDLE: FormState = { ok: false, message: "" };

function Alert({ state }: { state: FormState }) {
  if (!state.message) return null;
  const tone = state.ok ? "bg-forest/10 text-forest" : "bg-red-50 text-red-700";
  return (
    <p className={`border px-3 py-2.5 text-sm ${state.ok ? "border-forest/20" : "border-red-200"} ${tone}`} role="status">
      {state.message}
    </p>
  );
}

function FieldError({ state, name }: { state: FormState; name: string }) {
  const message = state.errors?.[name];
  if (!message) return null;
  return <p className="mt-1 text-xs text-red-600">{message}</p>;
}

function EyeToggle({ show, onToggle }: { show: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-soft hover:text-ink"
      onClick={onToggle}
      aria-label={show ? "Hide password" : "Show password"}
    >
      {show ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
      )}
    </button>
  );
}

export function LoginForm({ redirectTo = "/account" }: { redirectTo?: string }) {
  const [state, action, pending] = useActionState(loginAction, IDLE);
  const [showPassword, setShowPassword] = useState(false);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="redirectTo" value={redirectTo} />
      <div>
        <label className="label mb-2 block" htmlFor="login-email">Email</label>
        <input id="login-email" name="email" type="email" autoComplete="email" required className="field" placeholder="you@example.com" />
        <FieldError state={state} name="email" />
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <label className="label" htmlFor="login-password">Password</label>
          <Link href="/account/forgot-password" className="text-[0.7rem] text-ink-soft underline decoration-line underline-offset-4 hover:text-ink">
            Forgot password?
          </Link>
        </div>
        <div className="relative">
          <input
            id="login-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            className="field pr-10"
            placeholder="••••••••"
          />
          <EyeToggle show={showPassword} onToggle={() => setShowPassword((s) => !s)} />
        </div>
        <FieldError state={state} name="password" />
      </div>
      <Alert state={state} />
      <button type="submit" disabled={pending} className="btn btn-primary w-full py-4">
        {pending ? "Signing in…" : "Sign in securely"}
      </button>
      <p className="text-center text-sm text-ink-soft">
        New to SJ Golf?{" "}
        <Link href="/account/register" className="font-semibold text-forest underline decoration-line underline-offset-4">
          Create an account
        </Link>
      </p>
    </form>
  );
}

export function RegisterForm() {
  const [state, action, pending] = useActionState(registerAction, IDLE);
  const [showPassword, setShowPassword] = useState(false);

  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label mb-2 block" htmlFor="reg-first">First name</label>
          <input id="reg-first" name="firstName" autoComplete="given-name" required maxLength={60} className="field" />
          <FieldError state={state} name="firstName" />
        </div>
        <div>
          <label className="label mb-2 block" htmlFor="reg-last">Last name</label>
          <input id="reg-last" name="lastName" autoComplete="family-name" required maxLength={60} className="field" />
          <FieldError state={state} name="lastName" />
        </div>
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="reg-email">Email</label>
        <input id="reg-email" name="email" type="email" autoComplete="email" required maxLength={160} className="field" />
        <FieldError state={state} name="email" />
      </div>
      <div>
        <label className="label mb-2 block" htmlFor="reg-password">Password</label>
        <div className="relative">
          <input
            id="reg-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={200}
            className="field pr-10"
            placeholder="At least 8 characters"
          />
          <EyeToggle show={showPassword} onToggle={() => setShowPassword((s) => !s)} />
        </div>
        <FieldError state={state} name="password" />
        <PasswordMeter />
      </div>
      <label className="flex items-start gap-2.5 text-sm text-ink-soft">
        <input type="checkbox" name="acceptsMarketing" className="mt-0.5 size-4 accent-[#14392c]" />
        Email me new gear, offers and store news
      </label>
      <Alert state={state} />
      <button type="submit" disabled={pending} className="btn btn-primary w-full py-4">
        {pending ? "Creating account…" : "Create account"}
      </button>
      <p className="text-center text-xs leading-relaxed text-ink-soft">
        By creating an account you agree to our{" "}
        <Link href="/terms-of-service" className="underline decoration-line underline-offset-4">Terms of Service</Link> and{" "}
        <Link href="/privacy-policy" className="underline decoration-line underline-offset-4">Privacy Policy</Link>.
      </p>
      <p className="text-center text-sm text-ink-soft">
        Already have an account?{" "}
        <Link href="/account/login" className="font-semibold text-forest underline decoration-line underline-offset-4">
          Sign in
        </Link>
      </p>
    </form>
  );
}

export function PasswordMeter() {
  return (
    <p className="mt-2 text-[0.7rem] text-ink-soft">
      Use 8+ characters with a letter, a number, and at least one uppercase letter, symbol, or 12+ characters.
    </p>
  );
}

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState(requestPasswordResetAction, IDLE);
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label mb-2 block" htmlFor="forgot-email">Email</label>
        <input id="forgot-email" name="email" type="email" autoComplete="email" required className="field" placeholder="you@example.com" />
        <FieldError state={state} name="email" />
      </div>
      <Alert state={state} />
      <button type="submit" disabled={pending} className="btn btn-primary w-full py-4">
        {pending ? "Sending…" : "Send reset link"}
      </button>
      <p className="text-center text-sm text-ink-soft">
        <Link href="/account/login" className="font-semibold text-forest underline decoration-line underline-offset-4">
          ← Back to sign in
        </Link>
      </p>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction, IDLE);
  const [showPassword, setShowPassword] = useState(false);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <div>
        <label className="label mb-2 block" htmlFor="reset-password">New password</label>
        <div className="relative">
          <input
            id="reset-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={200}
            className="field pr-10"
          />
          <EyeToggle show={showPassword} onToggle={() => setShowPassword((s) => !s)} />
        </div>
        <FieldError state={state} name="password" />
        <PasswordMeter />
      </div>
      <Alert state={state} />
      <button type="submit" disabled={pending} className="btn btn-primary w-full py-4">
        {pending ? "Updating…" : "Set new password"}
      </button>
    </form>
  );
}
