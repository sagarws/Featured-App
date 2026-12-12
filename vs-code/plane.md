# Project: Mobile VS Code – React Native Development Environment

## 1. Project Objective

Build a professional Android mobile application inspired by Visual Studio Code (VS Code).

The application should provide a complete mobile coding environment that allows users to:

- Browse and manage project files and folders.
- Open and edit source code.
- Create, rename, move, and delete files.
- Use a fully functional code editor with syntax highlighting.
- Open and manage multiple editor tabs.
- Access an integrated terminal.
- Connect to remote development machines and VPS servers.
- Run Claude CLI directly inside the integrated terminal.
- Use Claude CLI to analyze, create, modify, and debug actual project files.
- Manage Git repositories.
- Work comfortably on small mobile screens.

The application should feel like a mobile version of VS Code, not a basic text editor.

## 2. Important Development Rules

Before starting implementation:

1. Analyze the existing repository and understand its architecture.
2. Check the current React Native version, dependencies, navigation, theme system, and coding conventions.
3. Create a `PROJECT_REQUIREMENTS.md` file containing all requirements.
4. Create a `progress.md` file with a percentage-based progress tracker.
5. Create an implementation plan with milestones.
6. Implement features incrementally.
7. Test each major feature before proceeding.
8. Do not remove or break existing functionality without explicit approval.
9. Avoid unnecessary dependencies and unsupported React Native packages.
10. Prioritize performance, memory efficiency, stability, and maintainability.

Do not just generate UI screens. Implement actual working functionality.

## 3. Technology Stack

Use the following architecture:

### Mobile Application
- React Native
- TypeScript
- React Navigation
- Zustand or an existing state-management solution
- React Native WebView where required for advanced editor components
- Monaco Editor embedded through a suitable WebView-based architecture, or another capable mobile-compatible editor if Monaco performance is unsuitable.

### Backend / Remote Development
- Node.js
- WebSocket for real-time communication
- SSH2 for remote server connections
- Secure file-system APIs
- Git CLI integration

### Terminal
- xterm.js or a suitable terminal emulator.
- WebSocket-based terminal communication.
- Support interactive shell sessions.
- Support command output, input, resizing, and terminal history.

Important: React Native itself cannot directly run a full Linux shell or Claude CLI. Claude CLI must execute in a supported remote environment or a separately configured local development host.

## 4. Main Application Layout

Create a VS Code-inspired interface with the following sections:

### A. Activity Bar

Provide mobile-friendly navigation icons:

- Explorer
- Search
- Source Control
- Extensions
- Terminal
- Claude AI
- Settings

On desktop-sized screens, use a traditional sidebar.

On mobile screens, use a bottom navigation bar or compact activity bar.

### B. File Explorer

Implement a fully functional project explorer.

Features:

- Browse folders recursively.
- Expand and collapse folders.
- Create files.
- Create folders.
- Rename files and folders.
- Delete files and folders.
- Copy and move files.
- Refresh project tree.
- Search files by filename.
- Display file extensions and appropriate icons.
- Display hidden files when enabled.
- Show current project root.

Support common programming file formats:

- .js
- .jsx
- .ts
- .tsx
- .json
- .html
- .css
- .scss
- .py
- .java
- .kt
- .php
- .go
- .rs
- .md
- .yaml
- .yml
- .xml
- .sql
- .sh
- .env

### C. Code Editor

Build a professional code editor with:

- Syntax highlighting.
- Line numbers.
- Current-line highlighting.
- Auto-indentation.
- Bracket matching.
- Code folding.
- Find and replace.
- Undo and redo.
- Multiple open tabs.
- Unsaved-change indicators.
- Auto-save configuration.
- Manual save.
- Copy, cut, and paste.
- Select all.
- Search within the current file.
- Configurable font size.
- Configurable line height.
- Word wrapping.
- Horizontal scrolling.
- Dark and light themes.

Support proper mobile keyboard handling.

The editor must remain usable when the Android keyboard is open.

Do not allow the keyboard to cover the active code line or editor controls.

### D. Multiple Editor Tabs

Allow users to:

- Open multiple files.
- Switch between tabs.
- Close individual tabs.
- Close all tabs.
- Identify unsaved files.
- Restore previously opened files.
- Navigate between recently opened files.

On mobile, implement horizontally scrollable tabs or a compact tab-switching interface.

### E. Integrated Terminal

Build a fully functional integrated terminal.

Features:

- Create multiple terminal sessions.
- Interactive shell input.
- Display command output in real time.
- Support command history.
- Support terminal resizing.
- Copy and paste.
- Clear terminal.
- Restart terminal.
- Close terminal.
- Switch between terminal sessions.
- Display terminal connection status.

The terminal must support commands such as:

- npm install
- npm run dev
- npm run build
- npm test
- git status
- git pull
- git push
- git checkout
- git commit
- node
- python

The actual commands must execute on the connected development machine, not inside the React Native JavaScript runtime.

## 5. Claude CLI Integration – Critical Feature

Claude CLI integration is one of the most important requirements.

I want to use Claude CLI from inside this mobile application just like I use it in my Mac terminal.

### Required Functionality

1. Connect to a remote development machine through SSH.
2. Open the remote project's root directory.
3. Start a terminal session in that directory.
4. Execute the Claude CLI command.
5. Display Claude CLI output in real time.
6. Allow the user to interact with Claude through terminal input.
7. Support interactive approval prompts.
8. Support Claude CLI's normal terminal interface where technically possible.
9. Allow Claude to read and modify actual project files.
10. Preserve Claude CLI sessions when navigating between application screens.
11. Allow users to reconnect to active sessions.
12. Display session status.

Claude CLI should work as closely as possible to its normal terminal experience.

Do not simulate Claude CLI using a chat interface.

Do not replace Claude CLI with a simple API call.

The goal is to run the actual installed Claude CLI executable in the remote development environment.

### Claude CLI Session Management

Implement:

- Start Claude session.
- Stop Claude session.
- Restart session.
- Reconnect to session.
- Session output history.
- Multiple project sessions.
- Working directory management.
- Connection error handling.

Respect Claude CLI's authentication, subscription, usage, and permission requirements.

Do not bypass its approval or security mechanisms.

### Terminal Compatibility

Claude CLI may use ANSI escape sequences, interactive terminal controls, cursor movement, and alternate screen buffers.

Use a terminal implementation that supports these features.

If a mobile terminal renderer cannot fully support Claude CLI's interactive interface, identify the limitation and implement the most compatible alternative without pretending full compatibility.

## 6. Remote Server Management

Create a dedicated Connections section.

Allow users to add and manage multiple development machines.

Connection fields:

- Connection name.
- Host/IP address.
- SSH port.
- Username.
- Authentication method.
- SSH private key.
- Password authentication, if supported.
- Default project directory.

Features:

- Test connection.
- Connect.
- Disconnect.
- Reconnect.
- Edit connection.
- Delete connection.
- Connection status.
- Recently connected machines.

Support VPS and Linux development servers.

Use secure credential storage. Never store SSH passwords or private keys in plain-text application storage or logs.

Prefer SSH keys and encrypted credential storage.

Validate host keys and protect against man-in-the-middle attacks.

## 7. Git Integration

Provide a VS Code-inspired source control interface.

Features:

- Git status.
- Changed files.
- Added files.
- Modified files.
- Deleted files.
- File diff viewer.
- Stage changes.
- Unstage changes.
- Commit changes.
- Pull.
- Push.
- Fetch.
- Branch listing.
- Switch branches.
- Create branches.
- Merge status.
- Commit history.

All Git operations should execute against the actual connected project repository.

## 8. Global Search

Implement project-wide search.

Features:

- Search text across files.
- Search filenames.
- Case-sensitive search.
- Whole-word search.
- Regex search as an optional feature.
- Search results grouped by file.
- Navigate directly to matching lines.
- Replace matches where supported.

Avoid unnecessarily expensive recursive searches. Implement exclusions for node_modules, build directories, .git, and other configurable folders.

## 9. Mobile-First Responsive UI

This is extremely important.

The application must be designed primarily for Android mobile devices.

Do not simply shrink the desktop VS Code interface.

Design a mobile-first experience.

### Mobile UI Requirements

- Responsive layouts.
- Touch-friendly buttons.
- Minimum comfortable touch target sizes.
- Compact toolbar.
- Collapsible file explorer.
- Full-screen editor mode.
- Bottom navigation.
- Bottom sheets for contextual actions.
- Mobile-friendly tab navigation.
- Keyboard-aware layouts.
- Swipe gestures where appropriate.
- Pull-to-refresh where useful.
- Proper Android back-button handling.
- Smooth animations.
- No horizontal overflow.
- No overlapping controls.

### Suggested Mobile Layout

Main screen:

1. Top toolbar: Project name, connection status, save indicator.
2. Main content: Code editor.
3. Bottom panel: Terminal / Problems / Output.
4. Bottom navigation: Explorer / Search / Git / Terminal / Claude.

The user should be able to switch between the editor and terminal quickly.

Support both portrait and landscape orientations.

### Responsive Design

Test on:

- Small Android screens.
- Standard Android screens.
- Large Android screens.
- Tablets.
- Landscape mode.

## 10. AI Development Interface

Apart from Claude CLI, provide a dedicated AI workspace entry.

However, Claude CLI must remain the primary AI development mechanism.

The AI workspace should allow users to:

- Open the Claude terminal.
- View active Claude sessions.
- See the current project.
- Jump to the files Claude modifies.
- Monitor command output.
- View session status.

Do not create a fake AI assistant that only returns text without changing actual project files.

## 11. Project Management

Allow users to:

- Add projects.
- Remove projects from the recent-project list.
- Open existing projects.
- Set project root directories.
- Switch between projects.
- View recent projects.
- Display project information.
- Reopen the last active project.

Support multiple remote machines and multiple projects per machine.

## 12. Settings

Implement:

- Dark theme.
- Light theme.
- Editor font size.
- Editor font family.
- Line height.
- Auto-save.
- Tab size.
- Word wrap.
- Terminal font size.
- Terminal theme.
- Default shell.
- Default connection.
- Keyboard shortcuts where practical.
- File exclusions.
- Connection preferences.

## 13. Security Requirements

Security is mandatory.

- Use encrypted credential storage.
- Do not expose SSH credentials in logs.
- Validate remote paths.
- Prevent directory traversal.
- Validate file operations.
- Protect WebSocket connections with authentication.
- Use secure transport.
- Implement session expiration.
- Validate SSH host keys.
- Never expose unrestricted server execution through an unauthenticated API.
- Use appropriate file permissions.
- Do not bypass Claude CLI permissions.

## 14. Performance Requirements

The app must work smoothly on normal Android devices.

Pay particular attention to:

- Large project directories.
- Large source files.
- Multiple open tabs.
- Long terminal outputs.
- WebSocket reconnections.
- Large Git repositories.
- Background and foreground transitions.

Requirements:

- Lazy-load file trees.
- Virtualize long file lists.
- Avoid unnecessary React re-renders.
- Limit terminal output buffering.
- Dispose unused WebViews and sessions.
- Avoid memory leaks.
- Debounce expensive search operations.
- Implement incremental file loading.
- Handle network disconnections gracefully.

Do not load an entire project into memory.

## 15. Error Handling

Implement proper error handling for:

- SSH connection failure.
- Authentication failure.
- Host key mismatch.
- Remote server unavailable.
- WebSocket disconnection.
- File read/write failure.
- Permission denied.
- Git errors.
- Claude CLI unavailable.
- Claude CLI authentication failure.
- Terminal session termination.
- Network interruption.

Show meaningful messages and recovery options.

Never silently ignore errors.

## 16. Testing Requirements

Test the complete functionality end to end.

### Code Editor Tests
- Open files.
- Edit files.
- Save files.
- Create files.
- Rename files.
- Delete files.
- Switch tabs.
- Restore unsaved state safely.
- Search and replace.

### Remote Development Tests
- Connect to VPS.
- Browse actual remote files.
- Edit remote files.
- Save remote changes.
- Reconnect after network interruption.
- Verify saved file contents on the server.

### Terminal Tests
- Execute normal shell commands.
- Run npm scripts.
- Run Git commands.
- Handle long-running processes.
- Handle interactive input.
- Resize terminal.
- Reconnect to sessions.

### Claude CLI Tests
- Launch actual Claude CLI.
- Verify interactive terminal compatibility.
- Send instructions.
- Allow Claude to modify files.
- Verify modifications on the remote machine.
- Test approval prompts.
- Test session disconnection and reconnection.
- Verify authentication errors are handled.

### Mobile UI Tests
- Portrait.
- Landscape.
- Android keyboard open.
- Small screen.
- Large screen.
- Navigation during active terminal sessions.

## 17. Development Milestones

Implement in the following order:

**Phase 1 – Foundation**
- Project setup and architecture.
- Navigation.
- Theme system.
- Responsive application shell.
- Connections management.

**Phase 2 – Remote File Explorer**
- SSH connection.
- Remote filesystem access.
- File and folder management.
- Project selection.

**Phase 3 – Code Editor**
- Editor integration.
- Syntax highlighting.
- Tabs.
- Save and auto-save.
- Find and replace.

**Phase 4 – Terminal**
- Terminal UI.
- WebSocket terminal connection.
- Interactive shell.
- Multiple terminal sessions.

**Phase 5 – Claude CLI**
- Actual Claude CLI execution.
- Interactive terminal compatibility.
- Session management.
- File modification verification.

**Phase 6 – Git**
- Git status.
- Diff viewer.
- Stage and commit.
- Branch management.
- Pull and push.

**Phase 7 – Advanced Features**
- Global search.
- Project history.
- Settings.
- AI workspace.
- Performance optimization.

**Phase 8 – QA and Release**
- End-to-end testing.
- UI testing.
- Memory profiling.
- Security review.
- Bug fixing.
- Release-ready Android build.

## 18. Progress Tracking

Create `progress.md`.

Maintain:

- Overall completion percentage.
- Phase-wise completion percentage.
- Completed features.
- Features in progress.
- Pending features.
- Known bugs.
- Test results.
- Technical limitations.
- Next implementation steps.

Update this file after every meaningful milestone.

Never mark a feature as completed until it has been implemented and tested.

## 19. Final Acceptance Criteria

The application is considered successful only when:

1. I can connect to my VPS from my Android phone.
2. I can browse my actual project directories.
3. I can open and edit source code.
4. I can save changes directly to the remote project.
5. I can open an integrated terminal.
6. I can execute real shell commands.
7. I can run Claude CLI from the terminal.
8. Claude CLI can modify actual project files.
9. I can see those changes in the code editor.
10. I can manage Git repositories.
11. The entire interface works comfortably on mobile.
12. The app handles network interruptions without losing unsaved changes.
13. The application remains stable during extended development sessions.

## 20. Instructions to Claude Agent

Work as a senior React Native engineer, remote development systems engineer, and UI/UX designer.

First inspect the repository and create the project plan.

Then implement the application incrementally.

Do not stop after creating UI mockups.

Do not claim a feature is working unless you have tested it.

Do not replace real functionality with dummy data or simulated responses.

When a feature requires backend infrastructure, implement the backend components and explain the deployment requirements.

If a technical limitation prevents exact VS Code compatibility, explain it and implement the best reliable alternative.

Prioritize a polished mobile experience, real remote code editing, and genuine Claude CLI terminal support.

The final result should feel like having a lightweight VS Code development environment in my Android phone.