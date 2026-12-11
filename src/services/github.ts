/**
 * Minimal GitHub REST client for the task-queue repo. The companion app
 * writes task documents and reads results, no server needed.
 *
 * Auth: a fine-grained personal access token (PAT) with contents read/write
 * on the queue repo. Stored on-device in AsyncStorage.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const TOKEN_KEY = '@ipc_github_token';
const REPO_KEY = '@ipc_github_queue_repo'; // "owner/repo"

export async function getGitHubConfig(): Promise<{ token: string; repo: string } | null> {
  const token = await AsyncStorage.getItem(TOKEN_KEY);
  const repo = await AsyncStorage.getItem(REPO_KEY);
  if (!token || !repo) return null;
  return { token, repo };
}

export async function setGitHubConfig(token: string, repo: string): Promise<void> {
  await AsyncStorage.setItem(TOKEN_KEY, token);
  await AsyncStorage.setItem(REPO_KEY, repo);
}

async function gh(cfg: { token: string; repo: string }, path: string, init?: RequestInit) {
  const res = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init?.headers ?? {}),
    },
  });
  return res;
}

function b64(s: string): string {
  return global.btoa ? global.btoa(unescape(encodeURIComponent(s))) : '';
}

/** Write (create or update) a file in the repo. */
export async function putFile(
  cfg: { token: string; repo: string },
  path: string,
  content: string,
  message: string
): Promise<boolean> {
  // get existing sha if any
  let sha: string | undefined;
  const existing = await gh(cfg, `/contents/${encodeURIComponent(path)}`);
  if (existing.ok) {
    const json = await existing.json();
    sha = json.sha;
  }
  const res = await gh(cfg, `/contents/${encodeURIComponent(path)}`, {
    method: 'PUT',
    body: JSON.stringify({
      message,
      content: b64(content),
      ...(sha ? { sha } : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub ${res.status}: ${body.slice(0, 200)}`);
  }
  return true;
}

/** Read a file's text content, or null if missing. */
export async function getFile(
  cfg: { token: string; repo: string },
  path: string
): Promise<string | null> {
  const res = await gh(cfg, `/contents/${encodeURIComponent(path)}`);
  if (!res.ok) return null;
  const json = await res.json();
  if (!json.content) return null;
  try {
    return decodeURIComponent(escape(global.atob(json.content.replace(/\n/g, ''))));
  } catch {
    return null;
  }
}

/** List file names in a directory, or [] if missing. */
export async function listDir(
  cfg: { token: string; repo: string },
  path: string
): Promise<string[]> {
  const res = await gh(cfg, `/contents/${encodeURIComponent(path)}`);
  if (!res.ok) return [];
  const json = await res.json();
  if (!Array.isArray(json)) return [];
  return json.map((f: any) => f.name).filter((n: string) => n.endsWith('.json'));
}

/** Delete a file (used to clear done tasks after reading). */
export async function deleteFile(
  cfg: { token: string; repo: string },
  path: string,
  message: string
): Promise<boolean> {
  const existing = await gh(cfg, `/contents/${encodeURIComponent(path)}`);
  if (!existing.ok) return false;
  const json = await existing.json();
  const res = await gh(cfg, `/contents/${encodeURIComponent(path)}`, {
    method: 'DELETE',
    body: JSON.stringify({ message, sha: json.sha }),
  });
  return res.ok;
}
