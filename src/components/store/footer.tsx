import Link from "next/link";
import Image from "next/image";
import { NewsletterForm } from "./newsletter-form";

type Cat = { slug: string; name: string };

export function Footer({
  categories,
  storeEmail = "support@sjgolfstore.com",
  storePhone = "(407) 555-0100",
  storeAddress = "Orlando, Florida",
}: {
  categories: Cat[];
  storeEmail?: string;
  storePhone?: string;
  storeAddress?: string;
}) {
  return (
    <footer className="border-t border-line bg-forest text-white">
      <div className="wrap grid gap-12 py-14 md:grid-cols-3 lg:grid-cols-5 lg:py-16">
        <div className="md:col-span-3 lg:col-span-2">
          <div className="flex items-center gap-3">
            <Image src="/sjgolfstore-logo.png" alt="SJ Golf Logo" width={40} height={40} className="h-10 w-auto object-contain brightness-0 invert opacity-90 transition-opacity hover:opacity-100" />
            <span className="leading-none">
              <span className="block text-[1.05rem] font-medium uppercase tracking-[0.24em] text-white">SJ Golf</span>
              <span className="mt-1 block text-[0.6rem] uppercase tracking-[0.28em] text-sand/80">{storeAddress}</span>
            </span>
          </div>
          <p className="mt-5 max-w-sm text-sm leading-relaxed text-white/70">
            Premium golf equipment for American golfers. Clubs, balls, bags, gloves, apparel, training aids and technology —
            fitted by people who play.
          </p>
          <div className="mt-7">
            <p className="eyebrow text-sand">Newsletter</p>
            <p className="mt-2 text-sm text-white/70">STAY IN THE GAME — new gear, offers and store news.</p>
            <div className="mt-3">
              <NewsletterForm source="footer" variant="dark" />
            </div>
          </div>
        </div>

        <div>
          <p className="eyebrow text-sand">Shop</p>
          <ul className="mt-4 space-y-2.5 text-sm text-white/75">
            <li><Link href="/shop" className="hover:text-white">All Equipment</Link></li>
            {categories.map((c) => (
              <li key={c.slug}>
                <Link href={`/${c.slug}`} className="hover:text-white">
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="eyebrow text-sand">Customer Service</p>
          <ul className="mt-4 space-y-2.5 text-sm text-white/75">
            <li><Link href="/contact" className="hover:text-white">Contact</Link></li>
            <li><Link href="/custom-orders" className="hover:text-white font-semibold">Custom Orders</Link></li>
            <li><Link href="/track-order" className="hover:text-white">Track Order</Link></li>
            <li><Link href="/faq" className="hover:text-white">FAQ</Link></li>
            <li><Link href="/shipping-policy" className="hover:text-white">Shipping Policy</Link></li>
            <li><Link href="/refund-policy" className="hover:text-white">Refund Policy</Link></li>
            <li><Link href="/account" className="hover:text-white">My Account</Link></li>
          </ul>
        </div>

        <div>
          <p className="eyebrow text-sand">Company</p>
          <ul className="mt-4 space-y-2.5 text-sm text-white/75">
            <li><Link href="/privacy-policy" className="hover:text-white">Privacy Policy</Link></li>
            <li><Link href="/terms-of-service" className="hover:text-white">Terms of Service</Link></li>
            <li><Link href="/shipping-policy" className="hover:text-white">Shipping</Link></li>
          </ul>
          <p className="eyebrow mt-7 text-sand">Support</p>
          <ul className="mt-3 space-y-1.5 text-sm text-white/75">
            <li>{storeEmail}</li>
            <li>{storePhone}</li>
            <li>Mon–Fri, 9am–6pm ET</li>
          </ul>
        </div>
      </div>

      <div className="border-t border-white/10">
        <div className="wrap flex flex-col items-center justify-between gap-4 py-6 text-xs text-white/55 md:flex-row">
          <p>© {new Date().getFullYear()} SJ Golf. All rights reserved.</p>
          <div className="flex items-center gap-3">
            {["VISA", "MASTERCARD", "AMEX", "APPLE PAY", "GOOGLE PAY"].map((p) => (
              <span key={p} className="border border-white/15 px-2 py-1 text-[0.6rem] tracking-[0.12em]">
                {p}
              </span>
            ))}
          </div>
          <p className="flex items-center gap-2">
            <span className="inline-block size-1.5 rounded-full bg-sand" /> Secure checkout · 256-bit SSL
          </p>
        </div>
      </div>
    </footer>
  );
}
