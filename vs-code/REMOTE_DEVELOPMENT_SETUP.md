# Remote development over SSH

The remote workspace works directly on your own VPS, Mac or Linux machine.

1. **Server.**
   * You need OpenSSH with SFTP.
   * Optional:
     * `git`;
     * `tmux` (sessions survive dropped connections and app restarts);
     * `rg` (faster search);
     * Claude Code (`curl -fsSL https://claude.ai/install.sh | bash`), installed for the SSH user.
2. **Phone.**
   * Home → Remote workspace → **Add server**: host, port, user.
   * Authentication: a key generated on the phone (copy its public key into the server's `~/.ssh/authorized_keys`), an imported key, or a password.
   * On first connect, compare the SHA-256 host-key fingerprint with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server before accepting.
3. **Projects.**
   * Open a folder on the server, or **Clone on server**. The clone runs `git clone` on the server with the server's own credentials.
4. **Everything else runs on the server:**
   * files over SFTP;
   * terminals and Claude CLI in an SSH PTY;
   * git and search via `exec`.

Remote and local projects are listed separately on Home. A local project never uses a server, and a remote project never uses the phone's Linux environment.
