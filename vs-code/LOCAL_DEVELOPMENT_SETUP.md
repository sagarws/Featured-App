# Local development on the phone

Everything here runs on the phone, inside MobileCode. You do not need a server or the Termux app.

## 1. Set up the Linux environment (once)

1. Go to Home → **Linux environment** → **Set up**.
   * It unpacks a bundled, checksum-verified Alpine Linux image.
   * This takes about a second and works offline. It needs a 64-bit ARM phone.
2. Under **Tools**, install what you need:
   * Git, Node.js, npm, Python, pip, Bash, Java, the C/C++ toolchain, Claude CLI.
   * Packages are downloaded from Alpine's signed repositories. Node + npm + Python is about 150 MB; Claude CLI is about 330 MB more.
   * A tool is shown as installed only after its program ran.
3. Any other Alpine package can be found under **Packages** (search, install, remove, update all). Each run's log is shown and can be cancelled.

## 2. Get a project

* **Clone.** Home → Local workspace → **Clone**. Enter an https URL and pick the branch and submodules.
  * Progress is shown and the clone can be cancelled.
  * For private GitHub repositories, first add a token: Settings → GitHub → Sign in with a token.
    * Use a fine-grained personal access token with "Contents: read and write" on the repositories you need.
    * The token is checked with GitHub and stored encrypted (Android Keystore).
    * It is only sent to github.com.
    * Sign out removes it from the phone. "Revoke tokens on github.com" opens GitHub's token page.
* **New.** An empty folder with a git repository (branch `main`).
* **Open.** Any folder under the phone's projects folder.

Projects live in the app's private storage (`/data/data/com.mobilecode/files/workspaces`). Other apps cannot read them. **Uninstalling MobileCode deletes them**, so push your work.

## 3. Work

* **Explorer, editor, search.** Same as for remote projects, and all of it works offline.
* **Git panel** (on the phone, using JGit):
  * status, diff, stage/unstage, discard, commit, pull, push, fetch, branches, merge, log, stash;
  * set your author name and email in Settings → Git;
  * pull/push need the network, and a token for GitHub.
* **Terminal.** Runs in the Linux environment, in the project folder. The `git` CLI works in the same repository.
  * `cd ~/projects` lists all local projects.
  * Before the environment is set up, the terminal falls back to Android's own shell (mksh + toybox: `ls`, `cat`, `grep`, `sed`, `tar`, … but no git/node/python).
* **Dev servers.**
  * `npm run dev` (or `node server.js`) keeps running while you switch to the browser and open `http://localhost:<port>`.
  * A "local session running" notification is shown while terminals are open.
  * Close the terminal to stop it.
* **Claude CLI.**
  * Install it under Tools, then start a Claude session from the Terminal or Claude tab of a local project.
  * The first time, sign in with your Claude account in the terminal.
  * It runs on the phone in the project folder and never on a server.
  * Status: runs on a device (2.1.346, OnePlus); sign-in and an editing session not yet verified (see progress.md).

## Limits

These are summarized from ANDROID_RUNTIME_LIMITATIONS.md:

* Programs run under proot (ptrace), so file-heavy commands (`npm install`, big `git status`) are slower than on a computer.
* No root access, no system services, and no ports below 1024.
* Android may stop background processes under memory pressure. Android 12+ can also kill apps that start very many child processes.
* Clone on the phone supports https only (no `git@` SSH URLs) and has no shallow clones.
* Only 64-bit ARM phones are supported.
