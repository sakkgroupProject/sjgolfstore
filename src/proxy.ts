import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "sj_session";

/** Routes that require an authenticated session cookie. */
const PROTECTED = ["/account", "/admin"];
/** Routes that must be reachable while signed out. */
const PUBLIC_ACCOUNT = [
  "/account/login",
  "/account/register",
  "/account/forgot-password",
  "/account/reset-password",
];

function applySecurityHeaders(response: NextResponse, request: NextRequest): NextResponse {
  const isDev = process.env.NODE_ENV !== "production";

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://js.stripe.com https://www.googletagmanager.com https://connect.facebook.net`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://images.pexels.com https://cdn.pixabay.com https://ik.imagekit.io https://*.stripe.com https://www.google-analytics.com https://www.facebook.com",
    "media-src 'self' blob: https://ik.imagekit.io",
    "connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com https://api.stripe.com https://*.stripe.com https://www.facebook.com https://connect.facebook.net",
    "frame-src 'self' https://js.stripe.com https://hooks.stripe.com",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-DNS-Prefetch-Control", "on");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(self), usb=()");
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  if (!isDev) {
    response.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }

  // Defence-in-depth CSRF: reject cross-site state-changing requests (exempt external webhooks verified by signature).
  const { pathname } = request.nextUrl;
  if (
    ["POST", "PUT", "PATCH", "DELETE"].includes(request.method) &&
    !pathname.startsWith("/api/webhooks/")
  ) {
    const origin = request.headers.get("origin");
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        const requestHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
        if (requestHost && originHost !== requestHost) {
          return new NextResponse("Cross-site request blocked", { status: 403 });
        }
      } catch {
        return new NextResponse("Invalid origin", { status: 403 });
      }
    }
  }

  return response;
}

export default function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value);

  const needsAuth = PROTECTED.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (needsAuth && !hasSession && !PUBLIC_ACCOUNT.some((p) => pathname.startsWith(p))) {
    // Allow /admin itself through so AdminLayout can render the admin sign-in form
    if (pathname === "/admin") {
      return applySecurityHeaders(NextResponse.next(), request);
    }
    const url = request.nextUrl.clone();
    url.pathname = pathname.startsWith("/admin") ? "/admin" : "/account/login";
    url.search = pathname.startsWith("/account") ? `?next=${encodeURIComponent(pathname + search)}` : "";
    return applySecurityHeaders(NextResponse.redirect(url), request);
  }

  return applySecurityHeaders(NextResponse.next(), request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
