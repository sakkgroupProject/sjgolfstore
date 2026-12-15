import { type ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Inter, Manrope } from "next/font/google";
import Script from "next/script";
import { getSettingsMap } from "@/lib/settings";
import "./globals.css";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sjgolfstore.com";

const sans = Inter({
  subsets: ["latin"],
  display: "swap",
  weight: ["300", "400", "500", "600"],
  variable: "--font-inter",
});

const display = Manrope({
  subsets: ["latin"],
  display: "swap",
  weight: ["200", "300", "400", "500"],
  variable: "--font-manrope",
});

const DEFAULT_TITLE = "SJ Golf | Premium Golf Equipment";
const DEFAULT_DESCRIPTION =
  "Premium golf clubs, balls, bags, gloves, apparel, training aids and technology. Free U.S. shipping on orders over $100.";

export async function generateMetadata(): Promise<Metadata> {
  const cfg = await getSettingsMap();
  const title = cfg.seo_default_title?.trim() || DEFAULT_TITLE;
  const description = cfg.seo_default_description?.trim() || DEFAULT_DESCRIPTION;
  const robotsValue = (cfg.seo_robots ?? "index, follow").toLowerCase();
  const allowIndex = !robotsValue.includes("noindex");
  const allowFollow = !robotsValue.includes("nofollow");

  return {
    metadataBase: new URL(siteUrl),
    title: {
      default: title,
      template: "%s | SJ Golf",
    },
    description,
    keywords: ["golf clubs", "golf balls", "golf bags", "golf gloves", "golf apparel", "golf store"],
    applicationName: "SJ Golf",
    authors: [{ name: "SJ Golf" }],
    openGraph: {
      type: "website",
      siteName: "SJ Golf",
      locale: "en_US",
      title,
      description,
      url: siteUrl,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
    robots: {
      index: allowIndex,
      follow: allowFollow,
      googleBot: { index: allowIndex, follow: allowFollow, "max-image-preview": "large", "max-snippet": -1 },
    },
    alternates: { canonical: "/" },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: "#14392c",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const cfg = await getSettingsMap();
  const rawGaId = cfg.ga_measurement_id?.trim() ?? "";
  const gaId = /^G-[A-Z0-9]+$/i.test(rawGaId) && !rawGaId.includes("XXXX") ? rawGaId : null;
  const rawPixelId = cfg.meta_pixel_id?.trim() ?? "";
  const metaPixelId = /^\d{8,20}$/.test(rawPixelId) ? rawPixelId : null;

  return (
    <html lang="en-US" className={`${sans.variable} ${display.variable}`}>
      <body className="bg-white text-ink antialiased overflow-x-hidden">
        {children}
        {gaId ? (
          <>
            <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
            <Script id="ga4-init" strategy="afterInteractive">
              {`window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', '${gaId}');`}
            </Script>
          </>
        ) : null}
        {metaPixelId ? (
          <Script id="meta-pixel-init" strategy="afterInteractive">
            {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${metaPixelId}');fbq('track','PageView');`}
          </Script>
        ) : null}
      </body>
    </html>
  );
}
