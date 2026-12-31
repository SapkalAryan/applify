const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("applify_token");
}

export function setToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token) localStorage.setItem("applify_token", token);
  else localStorage.removeItem("applify_token");
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new Error("Network error — backend may be waking up (Render free tier). Retry in a few seconds.");
  }

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const text = await res.text();
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed.detail === "string") {
          message = parsed.detail;
        } else if (parsed && parsed.detail) {
          message = JSON.stringify(parsed.detail);
        } else {
          message = text || message;
        }
      } catch {
        message = text || message;
      }
    } catch {}
    throw new Error(message);
  }
  return (await res.json()) as T;
}