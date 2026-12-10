import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import jwt from "jsonwebtoken";
import { SESSION_COOKIE_NAME } from "@/lib/auth";

// Convenience routing only (GB-15): it sends people without a session, or
// without the role a page is for, to sign-in before the page loads. It decodes
// the cookie without verifying it, so it's no security control; the backend
// verifies the session and authorizes every API request (task 5.7). The cookie
// is httpOnly, which hides it from page scripts but not from this server code.
export function proxy(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const pathname = req.nextUrl.pathname;

  const isDemoLogin = /^\/demo-login(?:\/|$)/.test(pathname);
  if ((isDemoLogin || /^\/data-demo(?:\/|$)/.test(pathname)) && process.env.NEXT_PUBLIC_DEMO !== "true") {
    return new NextResponse(null, { status: 404 });
  }
  if (isDemoLogin) return NextResponse.next();

  if (!token) {
    return NextResponse.redirect(new URL("/login/microsoft", req.url));
  }

  try {
    const decoded = jwt.decode(token);
    if (
      !decoded ||
      typeof decoded === "string" ||
      typeof decoded.exp !== "number" ||
      decoded.exp <= Date.now() / 1000 ||
      !Array.isArray(decoded.role) ||
      !decoded.role.every((role): role is string => typeof role === "string")
    ) {
      return NextResponse.redirect(new URL("/login/microsoft", req.url));
    }

    const roles = decoded.role.map((r) => r.toLowerCase());

    const roleBasedAccess: Record<string, RegExp[]> = {
      student: [/^\/dashboard(?:\/|$)/, /^\/course(?:\/|$)/, /^\/profile(?:\/|$)/],
      lecturer: [
        /^\/dashboard-lecturer(?:\/|$)/,
        /^\/course-lecturer(?:\/|$)/,
        /^\/history-lecturer(?:\/|$)/,
      ],
      scc: [/^\/dashboard-scc(?:\/|$)/],
      hop: [/^\/dashboard-hop(?:\/|$)/],
      admin: [
        /^\/dashboard-admin(?:\/|$)/,
        /^\/detail-admin-project(?:\/|$)/,
        /^\/manage-categories(?:\/|$)/,
        /^\/manage-student(?:\/|$)/,
        /^\/manage-transactions(?:\/|$)/,
        /^\/manage-users(?:\/|$)/,
        /^\/data-demo(?:\/|$)/,
      ],
    };

    const isAllowed = Object.entries(roleBasedAccess).some(
      ([role, paths]) =>
        roles.includes(role) && paths.some((regex) => regex.test(pathname))
    );

    if (!isAllowed) {
      return NextResponse.redirect(new URL("/login/microsoft", req.url));
    }
  } catch (error) {
    return NextResponse.redirect(new URL("/login/microsoft", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/course/:path*",
    "/dashboard/:path*",
    "/profile/:path*",
    "/course-lecturer/:path*",
    "/dashboard-lecturer/:path*",
    "/history-lecturer/:path*",
    "/dashboard-scc/:path*",
    "/dashboard-hop/:path*",
    "/dashboard-admin/:path*",
    "/detail-admin-project/:path*",
    "/manage-categories/:path*",
    "/manage-student/:path*",
    "/manage-transactions/:path*",
    "/manage-users/:path*",
    "/data-demo/:path*",
    "/demo-login/:path*",
  ],
};
