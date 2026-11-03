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

export default function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value);

  const needsAuth = PROTECTED.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (needsAuth && !hasSession && !PUBLIC_ACCOUNT.some((p) => pathname.startsWith(p))) {
    // If requesting /admin itself, allow it through so AdminLayout can show the login form
    if (pathname === "/admin") {
      return NextResponse.next();
    }
    const url = request.nextUrl.clone();
    url.pathname = pathname.startsWith("/admin") ? "/admin" : "/account/login";
    url.search = pathname.startsWith("/account") ? `?next=${encodeURIComponent(pathname + search)}` : "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
