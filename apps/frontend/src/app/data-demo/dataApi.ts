import { apiFetch, buildApiUrl } from "@/lib/apiFetch";

export const base = `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/data-tools`;

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const normalizedPath = `user/admin/data-tools${path.startsWith("/") ? path : `/${path}`}`;
  const headers: Record<string, string> = {};
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
  }
  const result = await apiFetch<T>(normalizedPath, {
    method: (init?.method as "GET" | "POST" | "PATCH" | "PUT" | "DELETE") ?? "GET",
    body: init?.body,
    headers,
    cache: "no-store",
    signal: init?.signal ?? undefined,
    fallbackMessage: "Request failed. Please retry.",
    networkErrorMessage: "Request failed. Please retry.",
  });
  if (!result.success) {
    throw new Error(
      result.status === 401
        ? "Your session expired. Sign in again at /demo-login."
        : result.status === 403
          ? "An administrator account is required."
          : result.message,
    );
  }
  return result.data;
}

export function dataToolsUrl(path: string, params?: Record<string, string | boolean | undefined>): string {
  const normalizedPath = `user/admin/data-tools${path.startsWith("/") ? path : `/${path}`}`;
  return buildApiUrl(normalizedPath, params).toString();
}
