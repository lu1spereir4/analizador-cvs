export async function preselectionRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, cache: 'no-store' });
  if (response.status === 401) window.location.assign('/login');
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(result?.error || 'No se pudo completar la operación.');
  }
  return result as T;
}

export function jsonRequest(method: 'POST' | 'PATCH', body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}
