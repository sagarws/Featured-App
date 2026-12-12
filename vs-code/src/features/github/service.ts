import { ssh, SshError } from '../../services/ssh';
import { useSettings } from '../settings/store';
import { GITHUB_TOKEN_SECRET, useGitHub, type GitHubAccount } from './store';

/**
 * Checks a personal access token against the GitHub API, then stores it encrypted
 * (Android Keystore). Only api.github.com sees the token; it is never logged and
 * never read back into JavaScript.
 */
export async function signIn(token: string): Promise<GitHubAccount> {
  const t = token.trim();
  if (!/^(gh[pousr]_|github_pat_)[A-Za-z0-9_]+$/.test(t)) {
    throw new SshError('INVALID_TOKEN', 'That does not look like a GitHub token (they start with ghp_ or github_pat_)', { origin: 'local' });
  }
  let res: Response;
  try {
    res = await fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch {
    throw new SshError('OFFLINE', 'No internet connection: signing in needs to reach github.com', { origin: 'local' });
  }
  if (res.status === 401) throw new SshError('AUTH_FAILED', 'GitHub rejected this token (wrong, expired or revoked)', { origin: 'local' });
  if (!res.ok) throw new SshError('FAILED', `GitHub answered ${res.status}`, { origin: 'local' });
  const user = (await res.json()) as { login: string; name: string | null; id: number };
  const scopes = (res.headers.get('x-oauth-scopes') ?? '')
    .split(',')
    .map(x => x.trim())
    .filter(Boolean);
  await ssh.saveSecret(GITHUB_TOKEN_SECRET, t);
  const account: GitHubAccount = { login: user.login, name: user.name ?? user.login, scopes, savedAt: Date.now() };
  useGitHub.getState().set(account);
  // Default commit identity for local projects: the account's private no-reply address.
  const st = useSettings.getState();
  if (!st.gitName || !st.gitEmail) {
    st.update({
      gitName: st.gitName || account.name,
      gitEmail: st.gitEmail || `${user.id}+${user.login}@users.noreply.github.com`,
    });
  }
  return account;
}

/** Forgets the token on this phone (revoke it on github.com to invalidate it everywhere). */
export async function signOut(): Promise<void> {
  await ssh.deleteSecret(GITHUB_TOKEN_SECRET).catch(() => undefined);
  useGitHub.getState().set(null);
}

/** Credentials reference for local git network operations (secret id only). */
export function gitAuth(url?: string): { secretId?: string; username?: string } {
  const account = useGitHub.getState().account;
  if (!account) return {};
  // Only send the GitHub token to GitHub.
  if (url && !/^https:\/\/(www\.)?github\.com\//i.test(url)) return {};
  return { secretId: GITHUB_TOKEN_SECRET, username: account.login };
}
