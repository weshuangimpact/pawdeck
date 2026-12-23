# PawDeck

**English** | [繁體中文](README.zh-TW.md)

Run and watch many Claude Code agents in one Windows window: every pane is a real PowerShell, you can see at a glance who is working and who is waiting for you, and you get notified when a turn finishes.

> **Beta.** The app's interface is currently **Traditional Chinese only**.
> PawDeck is an unofficial tool. It is not affiliated with or endorsed by Anthropic.

![PawDeck main window: four agent panes with status lights](docs/screenshots/main.png)

*All screenshots use made-up demo projects.*

## Download

**[Download the latest release](https://github.com/weshuangimpact/pawdeck/releases)** and get `PawDeck-Setup-<version>.exe`.

Requirements:

- Windows 10 or 11, 64-bit (x64)
- [Claude Code](https://code.claude.com/docs) installed and signed in (the `claude` command works in PowerShell)

## Install

1. Run the installer. It installs for the current user only and does not need administrator rights.
2. **The installer is not code-signed**, so Windows SmartScreen will probably warn you. Check the file first (below), then choose "More info → Run anyway".
3. To verify the download, compare its SHA-256 with `SHA256SUMS.txt` on the release page:

   ```powershell
   Get-FileHash .\PawDeck-Setup-1.1.0.exe -Algorithm SHA256
   ```

   If the value differs, do not run the file.

Upgrading from AgentDeck (the former name)? Quit AgentDeck from its tray icon, then install and open PawDeck. Settings, tabs, notifications, activity logs and custom pets are copied over, and the old folder is left in place. Uninstall AgentDeck when you are happy with the result.

## First-time setup

The home page walks you through four steps:

1. **Claude account**: shows your sign-in state. If needed, PawDeck runs the official `claude auth login`, and you finish in your browser.
2. **Work folder**: new tasks get their own folder in here.
3. **Hooks and status line**: lets PawDeck know what each agent is doing (see [what it changes](#what-pawdeck-does-to-your-computer)).
4. **Email notifications**: optional. Enter your own SMTP server, or skip it.

Agents that were already running must be restarted before PawDeck can detect them.

![First run](docs/screenshots/first-run.png)

## Features

- **Tabs and panes**: up to 16 real terminals per tab. Resize the grid while agents keep running, and restore everything after a restart.
- **Status lights**: blue is working, green is waiting for your reply, orange is waiting for permission, purple is no activity for a long time.
- **Email notifications**: sent when a turn finishes or an agent needs you. The mail contains the agent's own message, not a summary. Quiet hours are supported.
- **Usage and hardware**: Claude 5-hour and weekly usage, CPU, memory and disk, plus the load of each pane. PawDeck only warns; it never closes a pane for you.
- **Heartbeat and lost-contact detection**: a separate watchdog emails you if PawDeck itself dies. You can resume each pane afterwards.
- **Acai (阿財), the desk dog**: walks to the pane that needs you, collects notifications, answers questions about your past work, and can be replaced with your own pet.

![Home page](docs/screenshots/home.png)

![Acai's poses](docs/screenshots/acai.png)

## What PawDeck does to your computer

| What | Details |
|---|---|
| `~/.claude/settings.json` | Adds hooks and wraps the status line, only when you press Install. The file is backed up next to itself first (`settings.json.pawdeck-bak-…`). An existing status line keeps working. One click removes everything. Agents started outside PawDeck are not affected: the hook exits immediately |
| `%APPDATA%\PawDeck` | Settings, activity logs, notifications, custom pets, logs, and the hook scripts |
| Start with Windows | Optional, off by default |
| Prevent sleep | Optional, on by default, and only active while an agent is working. The screen can still turn off |
| Background processes | A watchdog and a small resource reader. Both stop when PawDeck exits |

### Uninstall completely

1. In PawDeck, open Settings → Hooks → **Remove hooks** (移除 hooks). Do this first.
2. Uninstall PawDeck in Windows Settings → Apps.
3. Delete `%APPDATA%\PawDeck` if you do not want to keep your data.

Forgot step 1? Entries in `~/.claude/settings.json` whose command contains `PAWDECK_SLOT` or `pawdeck-status.exe` belong to PawDeck and can be deleted.

## Privacy

- There is no telemetry and no PawDeck server. Settings and history are stored on your computer. Emails go through the SMTP server you set, and agents and Ask Acai use Claude.
- PawDeck never asks for, stores or reads your Claude password or credential files. It only runs `claude auth status`.
- Email goes only through the SMTP server you configure. The SMTP password is encrypted with Windows DPAPI.
- "Ask Acai" and custom pets run Claude Code with **your own account and use your quota**. Ask Acai can only read files; it has no tool for changing them.
- Photos you upload for a custom pet stay on your computer and are not sent to a model.

## Safety

The permission mode **"略過所有權限" (skip all permissions)** lets an agent run any command and change or delete any file without asking. It can also send data to the internet. Use it only in an environment you can afford to throw away. PawDeck asks twice and keeps showing a red warning, but it cannot protect you from what the agent then does.

## Known limitations

These have **not been tested by a person yet**:

- Installing on a clean computer
- Typing with a Chinese input method (Zhuyin) inside a pane, and dragging files into a pane
- Real Gmail delivery (tests use a local fake SMTP server)
- Real sleep and wake-up (tests simulate the system events), and automatic start after signing in to Windows
- Multiple monitors, and reading battery state on a laptop running on battery
- How the tray icon, taskbar badge and Windows desktop notifications look
- Signing in to or switching a real Claude account from the home page
- Whether the usage numbers match `/usage` in Claude Code

**Tests not fully rerun** (final 1.1.0 installer):

- The performance tests were not completed: the overhead of hardware monitoring and the run time of the status line helper have not been measured again on the final build. The heartbeat and lost-contact tests were rerun and passed.
- Every check in the Acai test passed, but the app then hung while closing: the window and all terminals were gone, yet the main PawDeck process did not exit. This happened once. The cause is not known, nor whether it can happen in normal use. If PawDeck will not open again after you close it, end the leftover `PawDeck.exe` in Task Manager.

By design:

- No software can send mail while the computer is off or asleep. PawDeck reports it the next time it starts.
- "No activity" does not mean an agent has crashed. Long builds look the same.
- CPU temperature is not shown, because it cannot be read reliably without administrator rights.

Please [report problems](https://github.com/weshuangimpact/pawdeck/issues).

## Build from source

Requires Windows, Node.js 22 or later, and the .NET Framework compiler that ships with Windows.

```powershell
npm install
npm run build       # also compiles two small helper programs
npm test            # unit and integration tests
npm run dist        # installer in release\
npm run test:e2e    # tests the packaged app; some suites run the real claude and use a little quota
```

See [docs/design.md](docs/design.md) for how it works and why, and [CONTRIBUTING.md](CONTRIBUTING.md) to contribute.

## License

Copyright 2026 WesmartAI Co., Ltd. (可信智慧整合有限公司, [wesmartai.net](https://wesmartai.net))

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Claude and Claude Code are trademarks of Anthropic. PawDeck is an independent, unofficial project with no affiliation with or endorsement by Anthropic.
