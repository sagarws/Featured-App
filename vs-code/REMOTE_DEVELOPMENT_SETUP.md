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

## Macs: Claude signed in with the Keychain

An SSH login on a Mac runs outside your desktop session, so the login Keychain is locked and
Claude Code says "Not logged in". MobileCode avoids this by opening terminals through the
Remote Terminal agent (127.0.0.1:7420), which runs inside your desktop session:

1. Install the agent once: Featured App → Remote Terminal → Allow phones (or the IDE extension).
   It writes `~/.remote-terminal/` (admin token, `install.json`).
2. Keep it running without any app open, with a login item:
   `~/Library/LaunchAgents/com.featuredapp.terminal-agent.plist` (copy it from the office Mac),
   then `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.featuredapp.terminal-agent.plist`.
   It starts the agent at login and after a crash, and waits while another agent (Featured App,
   the IDE) already uses the port. Log: `~/Library/Logs/featured-terminal-agent.log`.
   Turn off: `launchctl bootout gui/$(id -u)/com.featuredapp.terminal-agent`.
3. In MobileCode, Settings → "Use the computer's terminal agent" (on by default). New terminals
   and Claude sessions on that server go through the agent; reconnect once after installing it.

You must be logged in on the Mac (a locked screen is fine). Otherwise the app falls back to a
plain SSH terminal.
