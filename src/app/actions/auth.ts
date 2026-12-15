"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { addresses, auditLogs, passwordResetTokens, users } from "@/db/schema";
import {
  clearFailedLogins,
  createSession,
  destroyCurrentSession,
  getCurrentSessionId,
  getCurrentUser,
  getRequestIp,
  hashPassword,
  hashToken,
  isLocked,
  listSessions,
  passwordStrength,
  rateLimit,
  registerFailedLogin,
  revokeAllSessions,
  revokeSession,
  verifyPassword,
} from "@/lib/auth";
import { LOCKOUT_THRESHOLD, RATE_LIMITS } from "@/lib/auth-policy";
import { attachCartToUser } from "@/lib/cart";
import {
  addressSchema,
  fieldErrors,
  loginSchema,
  passwordChangeSchema,
  profileSchema,
  registerSchema,
  resetPasswordSchema,
  safeInternalPath,
} from "@/lib/validation";

export type FormState = {
  ok: boolean;
  message: string;
  errors?: Record<string, string>;
  field?: string;
};

const IDLE: FormState = { ok: false, message: "" };
const DUMMY_HASH = `v2$16384$8$1$YWJjZGVmZ2hpamtsbW5vcA==$${Buffer.alloc(64).toString("base64")}`;

async function clientKey(scope: string): Promise<string> {
  const ip = (await getRequestIp()) || "unknown";
  return `${scope}:${ip}`;
}

async function audit(actor: string, action: string, resource: string, detail: string) {
  try {
    const ip = (await getRequestIp()) || "127.0.0.1";
    await db.insert(auditLogs).values({ actor, action, resource, detail, ip });
  } catch {
    /* logging must never break auth */
  }
}

/* ---------------------------- login ---------------------------- */

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const rawEmail = String(formData.get("email") ?? "");
  const redirectTo = safeInternalPath(String(formData.get("redirectTo") ?? ""));

  const parsed = loginSchema.safeParse({ email: rawEmail, password: String(formData.get("password") ?? "") });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ...IDLE, message: Object.values(errors)[0] ?? "Check your details.", errors };
  }

  const limit = await rateLimit(
    await clientKey("login"),
    RATE_LIMITS.login.limit,
    RATE_LIMITS.login.windowSeconds,
  );
  if (!limit.ok) {
    return { ...IDLE, message: `Too many attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minute(s).` };
  }

  const rows = await db.select().from(users).where(eq(users.email, parsed.data.email)).limit(1);
  const user = rows[0];

  // Always run scrypt verification first for uniform timing, then check lockout/disabled
  // BEFORE revealing credential validity so locked/disabled accounts cannot be used as password oracles.
  const passwordOk = verifyPassword(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);

  if (user && isLocked(user)) {
    const mins = Math.max(1, Math.ceil((new Date(user.lockedUntil as Date).getTime() - Date.now()) / 60000));
    await audit(parsed.data.email, "Blocked locked sign in", `user #${user.id}`, "Account temporarily locked");
    return {
      ...IDLE,
      message: `Account temporarily locked after ${LOCKOUT_THRESHOLD} failed attempts. Try again in ${mins} minute(s).`,
    };
  }

  if (user && user.status === "disabled") {
    await audit(parsed.data.email, "Blocked disabled sign in", `user #${user.id}`, "Disabled account");
    return { ...IDLE, message: "This account has been disabled. Contact support for help." };
  }

  if (!user || !passwordOk) {
    if (user) await registerFailedLogin(user);
    await audit(parsed.data.email, "Failed sign in", user ? `user #${user.id}` : "unknown email", "Invalid credentials");
    return { ...IDLE, message: "Those credentials do not match our records." };
  }

  await clearFailedLogins(user.id);
  await createSession(user.id);
  await attachCartToUser(user.id);
  await audit(user.email, "Signed in", `user #${user.id}`, `Role: ${user.role}`);
  revalidatePath("/", "layout");

  if (user.role === "admin" || user.role === "staff") {
    redirect(redirectTo.startsWith("/admin") ? redirectTo : "/admin/dashboard");
  }
  redirect(redirectTo);
}

/* ---------------------------- register ---------------------------- */

export async function registerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = registerSchema.safeParse({
    firstName: String(formData.get("firstName") ?? ""),
    lastName: String(formData.get("lastName") ?? ""),
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
    acceptsMarketing: formData.get("acceptsMarketing") === "on",
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ...IDLE, message: Object.values(errors)[0] ?? "Check your details.", errors };
  }

  const limit = await rateLimit(
    await clientKey("register"),
    RATE_LIMITS.register.limit,
    RATE_LIMITS.register.windowSeconds,
  );
  if (!limit.ok) {
    return { ...IDLE, message: "Too many accounts created from this network. Try again later." };
  }

  const strength = passwordStrength(parsed.data.password);
  if (!strength.ok) return { ...IDLE, message: strength.message, field: "password" };

  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, parsed.data.email)).limit(1);
  if (existing[0]) {
    return { ...IDLE, message: "Unable to create an account with that email. Try signing in or resetting your password." };
  }

  let createdUserId: number;
  try {
    const inserted = await db
      .insert(users)
      .values({
        email: parsed.data.email,
        passwordHash: hashPassword(parsed.data.password),
        firstName: parsed.data.firstName,
        lastName: parsed.data.lastName,
        acceptsMarketing: parsed.data.acceptsMarketing ?? false,
        passwordChangedAt: new Date(),
      })
      .returning();
    createdUserId = inserted[0].id;
  } catch {
    return { ...IDLE, message: "Unable to create an account with that email. Try signing in instead." };
  }

  await createSession(createdUserId);
  await attachCartToUser(createdUserId);
  await audit(parsed.data.email, "Created account", `user #${createdUserId}`, "Customer registration");
  revalidatePath("/", "layout");
  redirect("/account");
}

/* ---------------------------- logout ---------------------------- */

export async function logoutAction() {
  const user = await getCurrentUser();
  if (user) {
    await audit(user.email, "Signed out", `user #${user.id}`, "Current session ended");
  }
  await destroyCurrentSession();
  revalidatePath("/", "layout");
  redirect("/");
}

/* ---------------------------- profile ---------------------------- */

export async function updateProfileAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return { ...IDLE, message: "Please sign in again." };

  const parsed = profileSchema.safeParse({
    firstName: String(formData.get("firstName") ?? ""),
    lastName: String(formData.get("lastName") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    acceptsMarketing: formData.get("acceptsMarketing") === "on",
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ...IDLE, message: Object.values(errors)[0] ?? "Check your details.", errors };
  }

  await db.update(users).set(parsed.data).where(eq(users.id, user.id));
  await audit(user.email, "Updated profile", `user #${user.id}`, "Contact details changed");
  revalidatePath("/account/profile");
  return { ok: true, message: "Profile updated." };
}

export async function changePasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return { ...IDLE, message: "Please sign in again." };

  const limit = await rateLimit(
    `pwchange:${user.id}`,
    RATE_LIMITS.passwordChange.limit,
    RATE_LIMITS.passwordChange.windowSeconds,
  );
  if (!limit.ok) return { ...IDLE, message: "Too many attempts. Try again shortly." };

  const parsed = passwordChangeSchema.safeParse({
    current: String(formData.get("current") ?? ""),
    next: String(formData.get("next") ?? ""),
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ...IDLE, message: Object.values(errors)[0] ?? "Check your details.", errors };
  }

  if (!verifyPassword(parsed.data.current, user.passwordHash)) {
    return { ...IDLE, message: "Your current password is incorrect.", field: "current" };
  }
  const strength = passwordStrength(parsed.data.next);
  if (!strength.ok) return { ...IDLE, message: strength.message, field: "next" };
  if (verifyPassword(parsed.data.next, user.passwordHash)) {
    return { ...IDLE, message: "Choose a password you have not used before.", field: "next" };
  }

  await db
    .update(users)
    .set({ passwordHash: hashPassword(parsed.data.next), passwordChangedAt: new Date() })
    .where(eq(users.id, user.id));
  await revokeAllSessions(user.id);
  await createSession(user.id);
  await audit(user.email, "Changed password", `user #${user.id}`, "Other sessions revoked");
  revalidatePath("/account/profile");
  return { ok: true, message: "Password changed. Other devices were signed out." };
}

/* ---------------------------- addresses ---------------------------- */

export async function saveAddressAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) return { ...IDLE, message: "Please sign in again." };

  const rawId = Number(formData.get("id") ?? 0);
  const parsed = addressSchema.safeParse({
    id: Number.isInteger(rawId) && rawId > 0 ? rawId : undefined,
    label: String(formData.get("label") ?? "Home"),
    firstName: String(formData.get("firstName") ?? ""),
    lastName: String(formData.get("lastName") ?? ""),
    address1: String(formData.get("address1") ?? ""),
    address2: String(formData.get("address2") ?? ""),
    city: String(formData.get("city") ?? ""),
    state: String(formData.get("state") ?? ""),
    postalCode: String(formData.get("postalCode") ?? ""),
    country: String(formData.get("country") ?? "United States"),
    phone: String(formData.get("phone") ?? ""),
    isDefault: formData.get("isDefault") === "on",
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ...IDLE, message: Object.values(errors)[0] ?? "Check the address fields.", errors };
  }

  const { id: addressId, ...addressFields } = parsed.data;

  if (addressId) {
    if (addressFields.isDefault) {
      await db.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, user.id));
    }
    await db
      .update(addresses)
      .set(addressFields)
      .where(and(eq(addresses.id, addressId), eq(addresses.userId, user.id)));
    revalidatePath("/account/addresses");
    return { ok: true, message: "Address updated." };
  }

  const existing = await db.select({ id: addresses.id }).from(addresses).where(eq(addresses.userId, user.id));
  if (existing.length >= 10) return { ...IDLE, message: "You have reached the maximum of 10 saved addresses." };

  const shouldDefault = addressFields.isDefault || existing.length === 0;
  if (shouldDefault) {
    await db.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, user.id));
  }
  await db.insert(addresses).values({ ...addressFields, isDefault: shouldDefault, userId: user.id });
  revalidatePath("/account/addresses");
  return { ok: true, message: "Address saved." };
}

export async function setDefaultAddressAction(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) return;
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;

  await db.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, user.id));
  await db.update(addresses).set({ isDefault: true }).where(and(eq(addresses.id, id), eq(addresses.userId, user.id)));
  revalidatePath("/account/addresses");
}

export async function deleteAddressAction(id: number) {
  const user = await getCurrentUser();
  if (!user) return;
  if (!Number.isInteger(id) || id <= 0) return;

  const target = await db
    .select({ id: addresses.id, isDefault: addresses.isDefault })
    .from(addresses)
    .where(and(eq(addresses.id, id), eq(addresses.userId, user.id)))
    .limit(1);
  if (!target[0]) return;

  await db.delete(addresses).where(and(eq(addresses.id, id), eq(addresses.userId, user.id)));

  if (target[0].isDefault) {
    const next = await db
      .select({ id: addresses.id })
      .from(addresses)
      .where(eq(addresses.userId, user.id))
      .orderBy(desc(addresses.id))
      .limit(1);
    if (next[0]) {
      await db.update(addresses).set({ isDefault: true }).where(eq(addresses.id, next[0].id));
    }
  }
  revalidatePath("/account/addresses");
}

/* ---------------------------- password reset ---------------------------- */

const RESET_UNIFORM_MESSAGE =
  "If an account exists for that email address, password reset instructions have been issued.";

export async function requestPasswordResetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.pick({ email: true }).safeParse({ email: String(formData.get("email") ?? "") });
  const limit = await rateLimit(
    await clientKey("pwreset"),
    RATE_LIMITS.passwordReset.limit,
    RATE_LIMITS.passwordReset.windowSeconds,
  );
  if (!limit.ok || !parsed.success) {
    return { ok: true, message: RESET_UNIFORM_MESSAGE };
  }

  const rows = await db.select().from(users).where(eq(users.email, parsed.data.email)).limit(1);
  if (rows[0] && rows[0].status !== "disabled") {
    const token = randomBytes(32).toString("base64url");
    await db.insert(passwordResetTokens).values({
      userId: rows[0].id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    await audit(rows[0].email, "Requested password reset", `user #${rows[0].id}`, "Reset token issued (1 hour)");

    if (process.env.NODE_ENV !== "production") {
      console.info(`[DEV ONLY] Password reset link for ${rows[0].email}: /account/reset-password?token=${token}`);
    }
  }
  return { ok: true, message: RESET_UNIFORM_MESSAGE };
}

export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const limit = await rateLimit(
    await clientKey("pwreset-use"),
    RATE_LIMITS.passwordResetUse.limit,
    RATE_LIMITS.passwordResetUse.windowSeconds,
  );
  if (!limit.ok) return { ...IDLE, message: "Too many attempts. Try again shortly." };

  const parsed = resetPasswordSchema.safeParse({
    token: String(formData.get("token") ?? ""),
    password: String(formData.get("password") ?? ""),
  });
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return { ...IDLE, message: Object.values(errors)[0] ?? "This reset link is invalid.", errors };
  }

  const strength = passwordStrength(parsed.data.password);
  if (!strength.ok) return { ...IDLE, message: strength.message, field: "password" };

  const tokenHash = hashToken(parsed.data.token);
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const consumed = await tx
      .update(passwordResetTokens)
      .set({ usedAt: now })
      .where(and(eq(passwordResetTokens.tokenHash, tokenHash), isNull(passwordResetTokens.usedAt)))
      .returning();
    const record = consumed[0];
    if (!record || new Date(record.expiresAt) < now) {
      return { ok: false as const, reason: "This reset link has expired. Request a new one." };
    }

    const userRows = await tx.select().from(users).where(eq(users.id, record.userId)).limit(1);
    const targetUser = userRows[0];
    if (!targetUser || targetUser.status === "disabled") {
      return { ok: false as const, reason: "This account is not eligible for password reset." };
    }

    await tx
      .update(users)
      .set({
        passwordHash: hashPassword(parsed.data.password),
        passwordChangedAt: now,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(users.id, record.userId));

    return { ok: true as const, userId: record.userId, email: targetUser.email };
  });

  if (!result.ok) {
    return { ...IDLE, message: result.reason };
  }

  await revokeAllSessions(result.userId);
  await audit(result.email, "Reset password", `user #${result.userId}`, "Password reset via token; sessions revoked");

  redirect("/account/login?reset=1");
}

/* ---------------------------- sessions ---------------------------- */

export async function revokeSessionAction(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) return;
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;

  const currentSessionId = await getCurrentSessionId();
  await revokeSession(user.id, id);
  await audit(user.email, "Revoked session", `session #${id}`, "Manual session revocation");

  if (currentSessionId === id) {
    await destroyCurrentSession();
    redirect("/account/login?signedout=1");
  }

  const active = await listSessions(user.id);
  if (!active.length) {
    await destroyCurrentSession();
    redirect("/account/login?signedout=1");
  }
  revalidatePath("/account/sessions");
}

export async function signOutEverywhereAction() {
  const user = await getCurrentUser();
  if (!user) return;
  await audit(user.email, "Signed out everywhere", `user #${user.id}`, "All sessions revoked");
  await revokeAllSessions(user.id);
  await destroyCurrentSession();
  redirect("/account/login?signedout=1");
}
