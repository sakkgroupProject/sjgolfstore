import "server-only";

import { createHmac, randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { passwordResetTokens, rateLimits, sessions, staffUsers, users, type UserRow } from "@/db/schema";
import { SCRYPT_PARAMS, hashPassword, passwordStrength, verifyPassword } from "@/lib/password";
import { LOCKOUT_MINUTES, LOCKOUT_THRESHOLD, MAX_SESSIONS_PER_USER, SESSION_TTL_DAYS } from "@/lib/auth-policy";

export { hashPassword, verifyPassword, passwordStrength, SCRYPT_PARAMS, LOCKOUT_MINUTES, LOCKOUT_THRESHOLD };

const globalForSecret = globalThis as typeof globalThis & { __sjSessionSecret?: string };
const SECRET = (() => {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  if (process.env.NODE_ENV === "production") {
    if (!globalForSecret.__sjSessionSecret) {
      console.error("SECURITY WARNING: SESSION_SECRET is not configured in production; using ephemeral process secret.");
      globalForSecret.__sjSessionSecret = randomBytes(32).toString("hex");
    }
    return globalForSecret.__sjSessionSecret;
  }
  return "sj-golf-store-dev-secret-change-me";
})();

export const SESSION_COOKIE = "sj_session";
export const CART_COOKIE = "sj_cart";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * SESSION_TTL_DAYS;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function sign(userId: number, tokenId: string): string {
  return createHmac("sha256", SECRET).update(`${userId}.${tokenId}`).digest("hex");
}

export function hashToken(token: string): string {
  return sha256(`${SECRET}:${token}`);
}

export async function getRequestIp(): Promise<string> {
  const hdrs = await headers();
  const realIp = hdrs.get("x-real-ip") ?? hdrs.get("cf-connecting-ip");
  if (realIp) return realIp.trim().slice(0, 64);
  const forwarded = hdrs.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  return "";
}

/* ------------------------------------------------------------------ *
 * Sessions — opaque token in an HttpOnly cookie, hash stored in Postgres
 * ------------------------------------------------------------------ */

export type SessionContext = { user: UserRow; sessionId: number };

export async function createSession(userId: number): Promise<void> {
  const tokenId = randomBytes(32).toString("base64url");
  const hdrs = await headers();
  const ip = await getRequestIp();
  const userAgent = (hdrs.get("user-agent") ?? "").slice(0, 250);
  const now = new Date();

  await db.transaction(async (tx) => {
    // Clean expired sessions for this user
    await tx.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)));

    await tx.insert(sessions).values({
      userId,
      tokenHash: hashToken(tokenId),
      ip,
      userAgent,
      expiresAt: new Date(now.getTime() + SESSION_TTL_SECONDS * 1000),
    });

    // Enforce active session cap per user
    const active = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
      .orderBy(sessions.id);

    if (active.length > MAX_SESSIONS_PER_USER) {
      const stale = active.slice(0, active.length - MAX_SESSIONS_PER_USER).map((s) => s.id);
      await tx.update(sessions).set({ revokedAt: now }).where(or(...stale.map((id) => eq(sessions.id, id))));
    }
  });

  const store = await cookies();
  store.set(SESSION_COOKIE, `${userId}.${tokenId}.${sign(userId, tokenId)}`, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_TTL_SECONDS,
  });
}

function parseCookie(value: string | undefined): { userId: number; tokenId: string } | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  if (!/^\d+$/.test(parts[0])) return null;
  const userId = Number(parts[0]);
  if (!Number.isSafeInteger(userId) || userId <= 0) return null;
  const expected = sign(userId, parts[1]);
  const provided = parts[2];
  // Support matching exact signature length using constant-time comparison
  if (provided.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(provided, "utf8"))) return null;
  return { userId, tokenId: parts[1] };
}

export async function getCurrentSession(): Promise<SessionContext | null> {
  const store = await cookies();
  const parsed = parseCookie(store.get(SESSION_COOKIE)?.value);
  if (!parsed) return null;

  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(parsed.tokenId)),
        eq(sessions.userId, parsed.userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  if (row.user.status === "disabled") return null;

  // Touch lastSeenAt at most once a minute to avoid write amplification
  if (Date.now() - new Date(row.session.lastSeenAt).getTime() > 60_000) {
    await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, row.session.id));
  }
  return { user: row.user, sessionId: row.session.id };
}

export async function getCurrentUser(): Promise<UserRow | null> {
  const ctx = await getCurrentSession();
  return ctx?.user ?? null;
}

export async function getCurrentSessionId(): Promise<number | null> {
  const ctx = await getCurrentSession();
  return ctx?.sessionId ?? null;
}

export async function destroyCurrentSession(): Promise<void> {
  const store = await cookies();
  const parsed = parseCookie(store.get(SESSION_COOKIE)?.value);
  if (parsed) {
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.tokenHash, hashToken(parsed.tokenId)));
  }
  store.delete(SESSION_COOKIE);
}

export async function revokeSession(userId: number, sessionId: number): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
}

export async function revokeAllSessions(userId: number): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

export async function listSessions(userId: number) {
  return db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .orderBy(desc(sessions.lastSeenAt));
}

/* ------------------------------------------------------------------ *
 * Account lockout
 * ------------------------------------------------------------------ */

export function isLocked(user: UserRow): boolean {
  return Boolean(user.lockedUntil && new Date(user.lockedUntil) > new Date());
}

export async function registerFailedLogin(user: UserRow): Promise<void> {
  const lockoutDate = new Date(Date.now() + LOCKOUT_MINUTES * 60_000);
  await db
    .update(users)
    .set({
      failedLoginCount: sql`CASE WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} <= NOW() THEN 1 ELSE ${users.failedLoginCount} + 1 END`,
      lockedUntil: sql`CASE WHEN (CASE WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} <= NOW() THEN 1 ELSE ${users.failedLoginCount} + 1 END) >= ${LOCKOUT_THRESHOLD} THEN ${lockoutDate} ELSE NULL END`,
    })
    .where(eq(users.id, user.id));
}

export async function clearFailedLogins(userId: number): Promise<void> {
  await db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(users.id, userId));
}

/* ------------------------------------------------------------------ *
 * Persistent rate limiting (atomic, per-key window, safe across instances)
 * ------------------------------------------------------------------ */

export type RateResult = { ok: boolean; remaining: number; retryAfterSeconds: number };

export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<RateResult> {
  const now = new Date();
  const windowStart = new Date(now.getTime() - windowSeconds * 1000);

  try {
    // Prune stale rate-limit rows, expired sessions, and expired reset tokens probabilistically (~2%)
    if (Math.random() < 0.02) {
      const pruneBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      await Promise.all([
        db.delete(rateLimits).where(and(lt(rateLimits.windowStart, pruneBefore), isNull(rateLimits.blockedUntil))),
        db.delete(sessions).where(lt(sessions.expiresAt, now)),
        db.delete(passwordResetTokens).where(lt(passwordResetTokens.expiresAt, now)),
      ]);
    }

    const rows = await db
      .insert(rateLimits)
      .values({ key, count: 1, windowStart: now })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`CASE WHEN ${rateLimits.windowStart} < ${windowStart} THEN 1 ELSE ${rateLimits.count} + 1 END`,
          windowStart: sql`CASE WHEN ${rateLimits.windowStart} < ${windowStart} THEN ${now} ELSE ${rateLimits.windowStart} END`,
          blockedUntil: sql`CASE WHEN ${rateLimits.windowStart} < ${windowStart} THEN NULL ELSE ${rateLimits.blockedUntil} END`,
        },
      })
      .returning();

    const row = rows[0];
    if (!row) {
      return { ok: false, remaining: 0, retryAfterSeconds: windowSeconds };
    }

    if (row.blockedUntil && new Date(row.blockedUntil) > now) {
      return {
        ok: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((new Date(row.blockedUntil).getTime() - now.getTime()) / 1000)),
      };
    }

    if (row.count > limit) {
      const elapsed = now.getTime() - new Date(row.windowStart).getTime();
      const retryAfterSeconds = Math.max(1, Math.ceil((windowSeconds * 1000 - elapsed) / 1000));
      return { ok: false, remaining: 0, retryAfterSeconds };
    }

    return { ok: true, remaining: Math.max(0, limit - row.count), retryAfterSeconds: 0 };
  } catch (err) {
    console.error("Rate limit error:", err);
    return { ok: false, remaining: 0, retryAfterSeconds: 30 };
  }
}

/* ------------------------------------------------------------------ *
 * Cart cookie
 * ------------------------------------------------------------------ */

export async function getCartToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(CART_COOKIE)?.value ?? null;
}

export async function setCartToken(token: string) {
  const store = await cookies();
  store.set(CART_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 60,
    secure: process.env.NODE_ENV === "production",
  });
}

/* ------------------------------------------------------------------ *
 * RBAC
 * ------------------------------------------------------------------ */

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  admin: ["*"],
  staff: ["orders.view", "orders.edit", "products.view", "inventory.view", "customers.view", "content.view"],
  customer: [],
};

export function can(user: UserRow | null, permission: string): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  const granted = ROLE_PERMISSIONS[user.role] ?? [];
  return granted.includes("*") || granted.includes(permission);
}

export async function requireStaff(): Promise<UserRow | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  if (user.role !== "admin" && user.role !== "staff") return null;

  // Enforce staffUsers status if a matching staff record exists
  const staffRow = await db
    .select({ status: staffUsers.status })
    .from(staffUsers)
    .where(eq(staffUsers.email, user.email))
    .limit(1);
  if (staffRow[0] && staffRow[0].status !== "active") {
    return null;
  }

  return user;
}
