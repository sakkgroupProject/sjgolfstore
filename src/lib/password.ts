import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/** scrypt parameters — OWASP-aligned for interactive login. */
export const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 } as const;

function b64(buf: Buffer): string {
  return buf.toString("base64");
}

/**
 * Hash a password with scrypt and a unique per-password salt.
 * Format: v2$N$r$p$salt$hash  (base64 segments) — versioned so parameters can
 * be strengthened later without invalidating existing accounts.
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize("NFKC"), salt, SCRYPT_PARAMS.keylen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  });
  return `v2$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${b64(salt)}$${b64(hash)}`;
}

/**
 * Constant-time password verification.
 * Accepts the current v2 format and the legacy `salt:hex` format used by early
 * seeds, so existing accounts keep working across upgrades.
 */
export function verifyPassword(password: string, stored: string): boolean {
  try {
    if (stored.startsWith("v2$")) {
      const parts = stored.split("$");
      if (parts.length !== 6) return false;
      const [, nStr, rStr, pStr, saltB64, hashB64] = parts;
      const N = Number(nStr);
      const r = Number(rStr);
      const p = Number(pStr);
      if (!Number.isInteger(N) || N < 1024 || !Number.isInteger(r) || r < 1 || !Number.isInteger(p) || p < 1) {
        return false;
      }
      if (!saltB64 || !hashB64) return false;
      const salt = Buffer.from(saltB64, "base64");
      const expected = Buffer.from(hashB64, "base64");
      if (salt.length < 8 || expected.length < 16) return false;
      const candidate = scryptSync(password.normalize("NFKC"), salt, expected.length, { N, r, p });
      return candidate.length === expected.length && timingSafeEqual(candidate, expected);
    }
    const parts = stored.split(":");
    if (parts.length !== 2) return false;
    const [salt, hash] = parts;
    if (!salt || !hash) return false;
    const expected = Buffer.from(hash, "hex");
    if (expected.length === 0) return false;
    const candidate = scryptSync(password.normalize("NFKC"), salt, expected.length);
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

export function passwordStrength(password: string): { ok: boolean; score: number; message: string } {
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  const common = ["password", "12345678", "qwerty", "golf1234", "letmein", "admin123", "iloveyou"];
  const lower = password.toLowerCase();
  if (password.length < 8 || common.some((w) => lower === w || lower.startsWith(w))) {
    return { ok: false, score, message: "Use at least 8 characters and avoid common passwords." };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, score, message: "Password must contain at least one letter and one number." };
  }
  if (score < 3) {
    return {
      ok: false,
      score,
      message: "Use 8+ chars with a letter, a number, and at least one uppercase letter, symbol, or 12+ characters.",
    };
  }
  return {
    ok: true,
    score,
    message: score >= 4 ? "Strong password" : "Good password",
  };
}
