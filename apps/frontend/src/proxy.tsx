import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { SESSION_COOKIE_NAME } from "@/lib/auth";

// Verifies the session cookie signature with jose (HS256) against JWT_SECRET
// before routing to protected pages (GB-15). The backend still verifies the
// session, credential_version, and role on every API request (task 5.7).
// The cookie is httpOnly, which hides it from page scripts but not from this server code.
export async function proxy(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const pathname = req.nextUrl.pathname;

  const isDemoLogin = /^\/demo-login(?:\/|$)/.test(pathname);
  if ((isDemoLogin || /^\/data-demo(?:\/|$)/.test(pathname)) && process.env.NEXT_PUBLIC_DEMO !== "true") {
    return new NextResponse(null, { status: 404 });
  }
  if (isDemoLogin) return NextResponse.next();

  const rawSecret = process.env.JWT_SECRET;
  const trimmedSecret = rawSecret?.trim();
  if (!token || !trimmedSecret || trimmedSecret.toLowerCase() === "change-me") {
    return NextResponse.redirect(new URL("/login/microsoft", req.url));
  }

  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(rawSecret), {
      algorithms: ["HS256"],
    });
    if (
      typeof payload.exp !== "number" ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= Date.now() / 1000 ||
      !Array.isArray(payload.role) ||
      !payload.role.every((role): role is string => typeof role === "string")
    ) {
      return NextResponse.redirect(new URL("/login/microsoft", req.url));
    }

    const roles = payload.role.map((r) => r.toLowerCase());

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
  } catch {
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
