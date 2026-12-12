import { isLocal } from '../../services/host';
import { LocalGit } from '../../services/local/git';
import { CliGit, type GitService } from '../../services/remote/git';
import { gitAuth } from '../github/service';
import type { Project } from '../projects/store';
import { useSettings } from '../settings/store';

/** The Git service for a project: JGit on this device, the git CLI on a server. */
export function gitFor(project: Pick<Project, 'connectionId' | 'root'>): GitService {
  if (isLocal(project.connectionId)) {
    return new LocalGit(project.root, {
      identity: () => {
        const s = useSettings.getState();
        return { authorName: s.gitName, authorEmail: s.gitEmail };
      },
      auth: gitAuth,
    });
  }
  return new CliGit(project.connectionId, project.root);
}
