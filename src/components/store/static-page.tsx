import type { Metadata } from "next";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { pages, settings } from "@/db/schema";
import { ContactForm } from "./contact-form";
import { QuotationForm } from "./quotation-form";

type PageRow = {
  slug: string;
  title: string;
  body: string;
};

export async function StaticPageView({ slug, fallbackPage }: { slug: string; fallbackPage?: PageRow }) {
  const [rows, settingRows] = await Promise.all([
    db.select().from(pages).where(and(eq(pages.slug, slug), eq(pages.isPublished, true))).limit(1),
    db.select().from(settings),
  ]);
  const page = rows[0] ?? fallbackPage;
  if (!page) notFound();

  const paragraphs = page.body.split("\n\n");
  const settingMap = Object.fromEntries(settingRows.map((s) => [s.key, s.value]));
  const storeEmail = settingMap.store_email || "support@sjgolfstore.com";

  return (
    <div className="wrap max-w-4xl py-14 md:py-20">
      <p className="eyebrow">SJ Golf Store</p>
      <h1 className="mt-3 text-4xl md:text-5xl">{page.title}</h1>
      <div className="mt-8 space-y-5">
        {paragraphs.map((p, i) => (
          <p key={i} className="whitespace-pre-line text-[0.95rem] leading-relaxed text-ink-soft">
            {p}
          </p>
        ))}
      </div>
      {slug === "contact" ? (
        <div className="mt-12 border-t border-line pt-10">
          <h2 className="text-2xl">Send us a message</h2>
          <p className="mt-2 text-sm text-ink-soft">
            Our team answers every enquiry within one business day ({storeEmail}).
          </p>
          <div className="mt-6">
            <ContactForm />
          </div>
        </div>
      ) : null}
      {slug === "faq" ? (
        <div className="mt-12 border-t border-line pt-8 text-sm">
          <p className="text-ink-soft">
            Still stuck? Email{" "}
            <Link href="/contact" className="font-semibold text-forest underline decoration-line underline-offset-4">
              our support team
            </Link>{" "}
            and we will help you find the right gear.
          </p>
        </div>
      ) : null}
      {slug === "custom-orders" ? (
        <div className="mt-12 border-t border-line pt-10">
          <h2 className="text-2xl">Customized for clubs or events</h2>
          <p className="mt-2 text-sm text-ink-soft font-medium">
            Minimum order quantities vary by product type (10+ sets for covers/kickback, 50+ for headwear, 100+ for golf balls).
          </p>
          <div className="mt-6">
            <QuotationForm />
          </div>
        </div>
      ) : null}
    </div>
  );
}

import { notFound } from "next/navigation";
export const staticPageMetadata = (title: string, description: string): Metadata => ({ title, description });
