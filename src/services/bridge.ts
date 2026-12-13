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

/** Reachable? Returns true/false; pingDetail returns the failure reason. */
export async function ping(host: string): Promise<boolean> {
  return (await pingDetail(host)).ok;
}

export async function pingDetail(host: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${base(host)}/ping`, { method: 'GET' });
    return { ok: res.ok, ...(res.ok ? {} : { error: `HTTP ${res.status}` }) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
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

// --- Conversations (persistent chat over the bridge) ---

export interface ConversationSummary {
  id: string;
  title: string;
  messages: number;
  lastAt: string | null;
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  text: string;
  at: string;
  model?: string;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ConversationMessage[];
}

export async function listConversations(host: string): Promise<ConversationSummary[]> {
  try {
    const res = await fetch(`${base(host)}/conversations`, { method: 'GET' });
    if (!res.ok) return [];
    const json = await res.json().catch(() => ({ conversations: [] }));
    return Array.isArray(json.conversations) ? json.conversations : [];
  } catch {
    return [];
  }
}

export async function fetchConversation(host: string, id: string): Promise<Conversation | null> {
  try {
    const res = await fetch(`${base(host)}/conversations/${encodeURIComponent(id)}`, { method: 'GET' });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json && json.ok ? json.conversation : null;
  } catch {
    return null;
  }
}

/** Append a message and run the assistant turn (bridge-side). Returns the
 * updated conversation; throws with detail on failure. */
export async function postConversationMessage(
  host: string,
  id: string,
  text: string,
  title?: string
): Promise<Conversation> {
  const res = await fetch(`${base(host)}/conversations/${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, ...(title ? { title } : {}) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `bridge ${res.status}`);
  }
  return json.conversation;
}

// --- Approvals (parked confirmation-required tool calls) ---

export interface PendingApproval {
  id: string;
  status: string;
  tool: string;
  input: unknown;
  conversationId: string | null;
  requestedAt: string;
  expiresAt: string;
}

export async function fetchPendingApprovals(host: string): Promise<PendingApproval[]> {
  try {
    const res = await fetch(`${base(host)}/approvals`, { method: 'GET' });
    if (!res.ok) return [];
    const json = await res.json().catch(() => ({ approvals: [] }));
    return Array.isArray(json.approvals) ? json.approvals : [];
  } catch {
    return [];
  }
}

export async function sendApprovalVerdict(
  host: string,
  id: string,
  verdict: 'allow' | 'deny'
): Promise<boolean> {
  try {
    const res = await fetch(
      `${base(host)}/approvals/${encodeURIComponent(id)}/${verdict}`,
      { method: 'POST' }
    );
    return res.ok;
  } catch {
    return false;
  }
}

// --- Graph hosting (transfer graphs to the device without a rebuild) ---

export interface HostedGraphInfo {
  name: string;
  file: string;
  nodes: number;
}

export async function listHostedGraphs(host: string): Promise<HostedGraphInfo[]> {
  try {
    const res = await fetch(`${base(host)}/graphs`, { method: 'GET' });
    if (!res.ok) return [];
    const json = await res.json().catch(() => ({ graphs: [] }));
    return Array.isArray(json.graphs) ? json.graphs : [];
  } catch {
    return [];
  }
}

export async function fetchHostedGraph(host: string, file: string): Promise<object | null> {
  try {
    const res = await fetch(`${base(host)}/graphs/${encodeURIComponent(file)}`, { method: 'GET' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// --- GitHub-issues transport (no local network, no token on the phone) ---

const ISSUE_REPO_KEY = '@ipc_issue_repo'; // "owner/repo" of the queue repo

export async function getIssueRepo(): Promise<string | null> {
  return AsyncStorage.getItem(ISSUE_REPO_KEY);
}
export async function setIssueRepo(repo: string): Promise<void> {
  await AsyncStorage.setItem(ISSUE_REPO_KEY, repo.trim().replace(/\/+$/, ''));
}

/** Open a pre-filled new-issue page in Safari. Login is Safari's session -
 * the app holds no credential. */
export function openIssue(repo: string, title: string, body: string): void {
  const url =
    `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}` +
    `&body=${encodeURIComponent(body)}`;
  // Linking is resolved at call site to keep this module importable in tests.
  require('react-native').Linking.openURL(url);
}

export interface IssueResult {
  number: number;
  title: string;
  answer: string | null; // the [remote-bridge] comment, if present
  state: string;
}

/** Read queue-repo issues (public/unauthenticated). Returns recent issues
 * with any [remote-bridge] answer comment. */
export async function fetchIssueResults(repo: string): Promise<IssueResult[]> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/issues?state=all&per_page=20&sort=updated`,
      { headers: { Accept: 'application/vnd.github+json' } }
    );
    if (!res.ok) return [];
    const issues = await res.json();
    if (!Array.isArray(issues)) return [];
    const out: IssueResult[] = [];
    for (const issue of issues) {
      if (!issue.number) continue;
      let answer: string | null = null;
      if (issue.comments > 0) {
        const cr = await fetch(
          `https://api.github.com/repos/${repo}/issues/${issue.number}/comments`,
          { headers: { Accept: 'application/vnd.github+json' } }
        );
        if (cr.ok) {
          const comments = await cr.json();
          if (Array.isArray(comments)) {
            const bridge = comments.filter((c: any) =>
              (c.body || '').startsWith('[remote-bridge]')
            );
            if (bridge.length > 0) {
              answer = bridge[bridge.length - 1].body.replace('[remote-bridge]', '').trim();
            }
          }
        }
      }
      out.push({
        number: issue.number,
        title: issue.title,
        answer,
        state: issue.state,
      });
    }
    return out;
  } catch {
    return [];
  }
}
