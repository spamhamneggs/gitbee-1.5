export type ApiSuccess<T = any> = {
  success: true;
  data: T;
  message?: string;
  status: number;
};

export type ApiFailure = {
  success: false;
  data?: undefined;
  message: string;
  status: number;
};

export type ApiResult<T = any> = ApiSuccess<T> | ApiFailure;

export type ApiQueryValue = string | number | boolean | null | undefined;

export interface ApiFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" | undefined;
  params?: Record<string, ApiQueryValue> | undefined;
  body?: unknown;
  credentials?: RequestCredentials | undefined;
  headers?: Record<string, string> | undefined;
  cache?: RequestCache | undefined;
  signal?: AbortSignal | undefined;
  fallbackMessage?: string | undefined;
  networkErrorMessage?: string | undefined;
  emptyDataFallback?: unknown;
  requireData?: boolean | undefined;
  /** Keep the configured fallback message on HTTP/API errors instead of surfacing raw backend text. */
  useFallbackOnApiError?: boolean | undefined;
  /** Separator used when joining array error messages (default ", "). */
  errorSeparator?: string | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Extracts a human-readable message from the backend's error envelope:
 * `{ status: false, message: "failed", errors: string | string[] | { field, message }[], data: null }`.
 */
export function extractApiError(
  errors: unknown,
  envelopeMessage?: unknown,
  fallback = "Request failed. Please try again.",
  separator = ", "
): string {
  if (typeof errors === "string" && errors.trim() !== "") {
    return errors.trim();
  }

  if (Array.isArray(errors)) {
    const parts = errors
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (isRecord(item) && typeof item.message === "string") {
          const msg = item.message.trim();
          if (!msg) return "";
          const field = typeof item.field === "string" ? item.field.trim() : "";
          return field && field !== "$" ? `${field}: ${msg}` : msg;
        }
        return "";
      })
      .filter((part) => part !== "");

    if (parts.length > 0) {
      return parts.join(separator);
    }
  }

  if (isRecord(errors) && typeof errors.message === "string" && errors.message.trim() !== "") {
    return errors.message.trim();
  }

  if (
    typeof envelopeMessage === "string" &&
    envelopeMessage.trim() !== "" &&
    envelopeMessage.trim().toLowerCase() !== "failed"
  ) {
    return envelopeMessage.trim();
  }

  return fallback;
}

export function buildApiUrl(
  path: string,
  params?: Record<string, ApiQueryValue>
): URL {
  const api = process.env.NEXT_PUBLIC_BACKEND_API;
  if (!api || !api.trim()) {
    throw new Error(
      "NEXT_PUBLIC_BACKEND_API is not configured. Set it and restart the frontend."
    );
  }

  const base = api.endsWith("/") ? api : `${api}/`;
  const url = new URL(path.replace(/^\/+/, ""), base);

  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return url;
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  return false;
}

export async function apiFetch<T = any>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<ApiResult<T>> {
  const {
    method = "GET",
    params,
    body,
    credentials = "include",
    headers,
    cache,
    signal,
    fallbackMessage = "Request failed. Please try again.",
    networkErrorMessage = "Couldn't reach the server. Please try again.",
    emptyDataFallback,
    requireData = false,
    useFallbackOnApiError = false,
    errorSeparator = ", ",
  } = options;

  let url: URL;
  try {
    url = buildApiUrl(path, params);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`API request failed (${path}):`, detail);
    return {
      success: false,
      message: fallbackMessage,
      status: 0,
    };
  }

  const init: RequestInit = {
    method,
    credentials,
    ...(cache ? { cache } : {}),
    ...(signal ? { signal } : {}),
  };

  const requestHeaders: Record<string, string> = { ...(headers ?? {}) };
  if (body !== undefined) {
    if (typeof FormData !== "undefined" && body instanceof FormData) {
      init.body = body;
    } else if (typeof body === "string") {
      if (!Object.keys(requestHeaders).some((k) => k.toLowerCase() === "content-type")) {
        requestHeaders["Content-Type"] = "application/json";
      }
      init.body = body;
    } else {
      if (!Object.keys(requestHeaders).some((k) => k.toLowerCase() === "content-type")) {
        requestHeaders["Content-Type"] = "application/json";
      }
      init.body = JSON.stringify(body);
    }
  }

  if (Object.keys(requestHeaders).length > 0) {
    init.headers = requestHeaders;
  }

  let response: Response;
  try {
    response = await fetch(url.toString(), init);
  } catch (error) {
    if (isAbortError(error, signal)) {
      return {
        success: false,
        message: "Request cancelled.",
        status: 0,
      };
    }
    console.warn(
      `API request failed (${path}):`,
      error instanceof Error ? error.message : error
    );
    return {
      success: false,
      message: networkErrorMessage,
      status: 0,
    };
  }

  const contentType = response.headers.get("content-type") ?? "unknown content type";
  if (!contentType.toLowerCase().includes("application/json")) {
    console.warn(
      `API request failed (${path}):`,
      `${url.origin}${url.pathname} returned HTTP ${response.status} (${contentType}) instead of JSON. Check that the backend is running and NEXT_PUBLIC_BACKEND_API points to its /api/ URL.`
    );
    return {
      success: false,
      message: fallbackMessage,
      status: response.status,
    };
  }

  let result: {
    status?: boolean;
    data?: T;
    message?: unknown;
    errors?: unknown;
  };
  try {
    result = await response.json();
  } catch (error) {
    console.warn(
      `API request failed (${path}):`,
      error instanceof Error ? error.message : error
    );
    return {
      success: false,
      message: fallbackMessage,
      status: response.status,
    };
  }

  if (!response.ok || !result || result.status !== true) {
    const reason = extractApiError(
      result?.errors,
      result?.message,
      fallbackMessage,
      errorSeparator
    );
    console.warn(
      `API request failed (${path}):`,
      `${url.origin}${url.pathname} returned HTTP ${response.status}: ${reason}`
    );
    return {
      success: false,
      message: useFallbackOnApiError ? fallbackMessage : reason,
      status: response.status,
    };
  }

  if (requireData && (result.data === undefined || result.data === null)) {
    return {
      success: false,
      message: fallbackMessage,
      status: response.status,
    };
  }

  return {
    success: true,
    data: (result.data !== undefined && result.data !== null
      ? result.data
      : emptyDataFallback !== undefined
        ? emptyDataFallback
        : result.data) as T,
    status: response.status,
  };
}
