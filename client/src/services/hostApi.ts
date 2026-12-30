/** Requests that need the host passcode: writing clues with AI, and saving or deleting games. */

const KEY = 'jeopardy_host_passcode';

export class HostApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const needsPasscode = (error: unknown) => error instanceof HostApiError && error.status === 401;

// Kept for this tab only, so it goes when the tab is closed
export const savedPasscode = () => sessionStorage.getItem(KEY) ?? '';

export async function hostFetch<T>(path: string, { method = 'GET', body, passcode = savedPasscode() }: { method?: string; body?: unknown; passcode?: string } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        ...(passcode && { 'X-Host-Passcode': encodeURIComponent(passcode) }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new HostApiError('Could not reach the server. Check your connection.', 0);
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) sessionStorage.removeItem(KEY);
  if (!response.ok) throw new HostApiError(data?.error || `The server had a problem (${response.status}).`, response.status);
  return data as T;
}

export interface AiStatus {
  ready: boolean;
  model: string;
  limit: number;
  left: number;
}

export const getAiStatus = (passcode?: string) => hostFetch<AiStatus>('/api/ai/status', { passcode });

/** Check a passcode with the server and remember it for this tab. */
export async function unlock(passcode: string) {
  const status = await getAiStatus(passcode);
  sessionStorage.setItem(KEY, passcode);
  return status;
}
