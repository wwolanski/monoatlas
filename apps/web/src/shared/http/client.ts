export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function requestResponse(url: string, init: RequestInit | undefined, allowNotModified: boolean): Promise<Response> {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store" });
  if (response.ok || (allowNotModified && response.status === 304)) return response;
  const error: unknown = await response.json().catch(() => null);
  const message = error && typeof error === "object" && "error" in error && typeof error.error === "string" ? error.error : null;
  throw new HttpError(response.status, message || `Request failed (${response.status}).`);
}

export function request(url: string, init?: RequestInit): Promise<Response> {
  return requestResponse(url, init, false);
}

export function requestConditional(url: string, init?: RequestInit): Promise<Response> {
  return requestResponse(url, init, true);
}
