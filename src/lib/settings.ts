import { cache } from "react";
import { db } from "@/db";
import { settings } from "@/db/schema";

/**
 * Request-scoped memoized settings lookup shared across root layout,
 * metadata generation, storefront layout, homepage, and cart calculations.
 */
export const getSettingsMap = cache(async (): Promise<Record<string, string>> => {
  try {
    const rows = await db.select({ key: settings.key, value: settings.value }).from(settings);
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  } catch {
    return {};
  }
});
