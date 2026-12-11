/**
 * Client for the Remote Task Bridge's local HTTP server (on the Mac).
 * The phone POSTs tasks and GETs results over the shared network; the Mac
 * (which holds the GitHub credentials) handles all GitHub traffic. No token
 * on the phone.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const HOST_KEY = '@ipc_bridge_host'; // e.g. "192.168.1.20:31415"

export async function getBridgeHost(): Promise<string | null> {
  return AsyncStorage.getItem(HOST_KEY);
}

export async function setBridgeHost(host: string): Promise<void> {
  await AsyncStorage.setItem(HOST_KEY, host.trim().replace(/^https?:\/\//, '').replace(/\/+$/, ''));
}

function base(host: string): string {
  return `http://${host}`;
}

export interface BridgeResult {
  id: string;
  ok: boolean;
  output: string;
  model?: string;
  finishedAt: string;
}

/** Reachable? */
export async function ping(host: string): Promise<boolean> {
  try {
    const res = await fetch(`${base(host)}/ping`, { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}

/** Submit a task. Returns the task id on success, throws with detail on failure. */
export async function submitTask(
  host: string,
  task: Record<string, unknown>
): Promise<string> {
  const res = await fetch(`${base(host)}/task`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(task),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `bridge ${res.status}`);
  }
  return json.id;
}

/** Read finished results (does not consume them). */
export async function fetchResults(host: string): Promise<BridgeResult[]> {
  const res = await fetch(`${base(host)}/results`, { method: 'GET' });
  if (!res.ok) return [];
  const json = await res.json().catch(() => ({ results: [] }));
  return Array.isArray(json.results) ? json.results : [];
}

/** Mark results consumed so the bridge clears them. */
export async function consumeResults(host: string, ids: string[]): Promise<void> {
  await fetch(`${base(host)}/consume`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  }).catch(() => {});
}
