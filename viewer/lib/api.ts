import type { ConfigIssue, MappingConfig, MappingSchema, OutputFormat, MappingValidation } from "./types";

export const fetchResponse = (path: string, init?: RequestInit): Promise<Response> => fetch(path, init);

export class RequestError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function request<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
  let response: Response;
  try {
    let init: RequestInit;
    if (body === undefined) {
      init = method === "DELETE" ? { method, cache: "no-store" } : { cache: "no-store" };
    } else if (body instanceof FormData) {
      init = { method, body };
    } else {
      init = {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      };
    }
    response = await fetchResponse(path, init);
  } catch {
    throw new RequestError("We could not connect. Please check your connection and try again.", 0);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new RequestError(data?.error ?? "We could not complete this request. Please try again.", response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

/** An API error with the server's message and any mapping issues. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public issues: ConfigIssue[] = [],
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetchResponse(path, init);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("Cannot reach the conversion API. Is mrinterop-server running?", 0);
  }
  if (!res.ok) {
    let body: { error?: string; issues?: ConfigIssue[] } = {};
    try {
      body = await res.json();
    } catch {
      /* not JSON (proxy error page) */
    }
    const msg = body.error ?? (res.status >= 500 ? "Cannot reach the conversion API. Is mrinterop-server running?" : res.statusText);
    throw new ApiError(msg, res.status, body.issues ?? []);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const json = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
  signal,
});

export const api = {
  defaultMapping: () => call<MappingConfig>("/api/mapping/default"),
  schema: () => call<MappingSchema>("/api/mapping/schema"),
  validate: (cfg: unknown, signal?: AbortSignal, format: OutputFormat = "glb") =>
    call<MappingValidation>(`/api/mapping/validate?format=${format}`, json(cfg, signal)),
};
