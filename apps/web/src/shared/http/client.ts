export async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store" });
  if (response.ok) return response;
  const error: unknown = await response.json().catch(() => null);
  const message = error && typeof error === "object" && "error" in error && typeof error.error === "string" ? error.error : null;
  throw new Error(message || `Request failed (${response.status}).`);
}
