import type { RedirectRequest } from "@azure/msal-browser";

export interface Session {
  nim: string;
  name: string;
  email: string;
  activeRole: string;
  roles: string[];
  authMethod: "sso" | "local";
}

// Must match the backend's COOKIE_NAME; `pnpm env:sync` copies it over. Only
// the Next proxy (server side) reads the cookie: it's httpOnly, so browser code
// can't, and gets the session from GET /api/auth/session instead.
export const SESSION_COOKIE_NAME =
  process.env.NEXT_PUBLIC_COOKIE_NAME || "gitbee_token";

// Mirrors the backend's BYPASS_SSO gate: opt-in, and never in a production build.
export const SSO_BYPASS_ENABLED =
  process.env.NEXT_PUBLIC_BYPASS_SSO === "true" &&
  process.env.NODE_ENV !== "production";

// Shown in dev/test builds; production builds redirect /login to /login/microsoft.
export const LOCAL_LOGIN_ENABLED =
  process.env.NODE_ENV !== "production" &&
  process.env.NEXT_PUBLIC_ENABLE_LOCAL_LOGIN !== "false";  

const DASHBOARD_BY_ROLE: Record<string, string> = {
  student: "/dashboard",
  lecturer: "/dashboard-lecturer",
  scc: "/dashboard-scc",
  hop: "/dashboard-hop",
  admin: "/dashboard-admin",
};

export const dashboardPathForRole = (role: string | undefined) =>
  role ? DASHBOARD_BY_ROLE[role.toLowerCase()] : undefined;

export const MICROSOFT_SCOPES = ["openid", "profile", "email", "user.read"];

// For the Login buttons outside /login. MSAL returns to the page where a login
// started unless told otherwise, but only /login/microsoft finishes it.
export const MICROSOFT_LOGIN_REQUEST: RedirectRequest = {
  scopes: MICROSOFT_SCOPES,
  prompt: "select_account",
  redirectStartPage: "/login/microsoft",
};

const INTERACTION_REQUIRED_CODES = new Set([
  "interaction_required",
  "consent_required",
  "login_required",
  "no_tokens_found",
]);

export const isInteractionRequired = (error: unknown): boolean => {
  if (typeof error !== "object" || error === null) return false;
  if ("name" in error && error.name === "InteractionRequiredAuthError") {
    return true;
  }
  if (
    "errorCode" in error &&
    typeof error.errorCode === "string" &&
    INTERACTION_REQUIRED_CODES.has(error.errorCode)
  ) {
    return true;
  }
  return false;
};
