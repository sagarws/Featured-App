import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GitService, GitStatus } from '../../services/remote/git';
import { describeError } from '../../services/ssh';
import { toast } from '../../shared/components/dialogs';
import { useConnStatus } from '../connections/store';
import { useProject } from '../projects/store';
import { gitFor } from './gitFor';

/** Git status for a project, refreshed when visible and after every operation. */
export function useGit(pid: string, visible: boolean) {
  const project = useProject(pid);
  const conn = useConnStatus(project?.connectionId);
  const git = useMemo(() => (project ? gitFor(project) : null), [project]);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!git) return;
    setLoading(true);
    try {
      setStatus(await git.status());
      setError(null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [git]);

  useEffect(() => {
    if (!visible || conn.status !== 'connected') return;
    void refresh();
    const id = setInterval(() => void refresh(), 10000);
    return () => clearInterval(id);
  }, [visible, conn.status, refresh]);

  /** Runs a git operation with a busy label, shows errors, then refreshes. */
  const run = useCallback(
    async (label: string, op: (g: GitService) => Promise<unknown>, success?: string): Promise<boolean> => {
      if (!git) return false;
      setBusy(label);
      try {
        await op(git);
        if (success) toast(success, 'success');
        return true;
      } catch (e) {
        toast(describeError(e), 'error');
        return false;
      } finally {
        setBusy(null);
        void refresh();
      }
    },
    [git, refresh],
  );

  return { git, status, loading, busy, error, refresh, run, project };
}
