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

const ATTEMPT_MS = 20_000;
const GIVE_UP_MS = 75_000; // A sleeping free server takes about a minute to wake
const pause = (ms: number) => new Promise((done) => window.setTimeout(done, ms));

/** One try. Null means it never got through to the app: no connection, no answer in time, or a server still starting. */
async function attempt(path: string, init: RequestInit) {
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), ATTEMPT_MS);
  try {
    const response = await fetch(path, { ...init, signal: abort.signal });
    const data = await response.json().catch(() => null);
    return data || response.status < 502 ? { response, data } : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Phones drop connections that sit idle and do not resend a POST, so this tries again by itself. Every request must
 * therefore be safe to repeat: a new job carries its own id.
 */
export async function hostFetch<T>(path: string, { method = 'GET', body, passcode = savedPasscode() }: { method?: string; body?: unknown; passcode?: string } = {}): Promise<T> {
  const init: RequestInit = {
    method,
    headers: {
      ...(passcode && { 'X-Host-Passcode': encodeURIComponent(passcode) }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  const started = Date.now();
  let result = await attempt(path, init);
  for (let wait = 500; !result && Date.now() - started < GIVE_UP_MS; wait = Math.min(wait * 2, 5000)) {
    await pause(wait);
    result = await attempt(path, init);
  }
  if (!result) throw new HostApiError('Could not reach the server. Check your connection, then try again.', 0);
  const { response, data } = result;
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
