import type { Session } from "@/lib/auth";
import { apiFetch, buildApiUrl, extractApiError, type ApiResult } from "@/lib/apiFetch";

type LoginResult = ApiResult<Session>;

// The session comes from the response that sets the cookie, so a second request
// cannot fail after the server has already changed the signed-in identity.
const sessionResult = (session: Session | undefined, status: number): LoginResult =>
  session
    ? { success: true, data: session, status }
    : {
        success: false,
        message: "The backend returned no session. Please sign in again.",
        status,
      };

export const loginLocal = async (
  identifier: string,
  password: string
): Promise<LoginResult> => {
  const result = await apiFetch<{ session?: Session }>("auth/login-local", {
    method: "POST",
    body: { identifier, password },
    fallbackMessage: "Invalid NIM, email, lecturer code, or password.",
    networkErrorMessage: `Couldn't reach the backend at ${process.env.NEXT_PUBLIC_BACKEND_API}. Is it running?`,
  });

  if (result.success) {
    return sessionResult(result.data?.session, result.status);
  }

  if (result.status === 404) {
    return {
      success: false,
      message: "Credential login is disabled in production builds.",
      status: 404,
    };
  }

  return result;
};

export const getSession = async (signal?: AbortSignal): Promise<Session | null> => {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(
    () => controller.abort(new DOMException("Session request timed out", "TimeoutError")),
    10_000
  );
  try {
    const url = buildApiUrl("auth/session").toString();
    const response = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status === 401) return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      throw new Error(`Couldn't load the session (HTTP ${response.status}).`);
    }
    const result = (await response.json()) as {
      status?: boolean;
      data?: Session;
      errors?: unknown;
      message?: unknown;
    };
    if (!response.ok || !result.status || !result.data) {
      throw new Error(
        extractApiError(result?.errors, result?.message, "Couldn't load the session.")
      );
    }
    return result.data;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
};

export const login = async (
  microsoftToken: string,
  role?: string
): Promise<LoginResult> => {
  const result = await apiFetch<{ session?: Session }>("auth/login", {
    method: "POST",
    body: { microsoft_token: microsoftToken, role },
    fallbackMessage: "Login failed",
    networkErrorMessage: "Couldn't sign in. Please try again.",
  });

  if (result.success) {
    return sessionResult(result.data?.session, result.status);
  }
  return result;
};

// Every login method switches with its verified session cookie.
export const switchRole = async (role: string): Promise<LoginResult> => {
  const result = await apiFetch<{ session?: Session }>("auth/session/role", {
    method: "POST",
    body: { role },
    fallbackMessage: "Role switch failed",
    networkErrorMessage: "Couldn't switch roles. Please try again.",
  });

  if (result.success) {
    return sessionResult(result.data?.session, result.status);
  }
  return result;
};

// Signs in as the backend's local dev account (BYPASS_SSO only). Failures
// come back with a message meant for the developer looking at the page.
export const loginDevBypass = async (): Promise<LoginResult> => {
  const result = await apiFetch<{ session?: Session }>("auth/login-dev", {
    method: "POST",
    fallbackMessage: "Dev login failed.",
    networkErrorMessage: `Couldn't reach the backend at ${process.env.NEXT_PUBLIC_BACKEND_API}. Is it running?`,
  });

  if (result.success) {
    return sessionResult(result.data?.session, result.status);
  }
  if (result.status === 0) {
    return result;
  }
  if (result.status === 404) {
    return {
      success: false,
      message:
        "The backend has the SSO bypass turned off. Set BYPASS_SSO=true in the root .env, run pnpm env:sync, and restart the backend.",
      status: 404,
    };
  }
  return {
    success: false,
    message: `${result.message || `HTTP ${result.status}`} Check the backend log; if the database is behind, apply the migrations (see the README).`,
    status: result.status,
  };
};

export const logout = async (): Promise<void> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const url = buildApiUrl("auth/logout").toString();
    const response = await fetch(url, {
      method: "POST",
      credentials: "include",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Couldn't sign out. Please try again.");
  } finally {
    clearTimeout(timeout);
  }
};
