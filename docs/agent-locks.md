# Agent coordination

This repository is shared by Claude, Codex, Manus, and local developers. Git is the coordination mechanism; there is no external agent-to-agent channel.

## Before editing

1. Pull the latest branch state:
   ```powershell
   git pull --ff-only origin main
   ```
2. Check this file for an active claim on the file you need to edit.
3. For a shared or high-conflict file, add a temporary claim below with your agent name, UTC date, file, and reason. Commit the claim only if the work will span multiple commits or sessions; otherwise coordinate through a small, immediate commit.
4. Remove your claim when the change is pushed.

Claims must be short-lived. Treat a claim older than 24 hours as stale unless the owner has explicitly extended it.

## Before pushing

Fetch and rebase onto the latest main, resolve conflicts without force-pushing, run the checks relevant to the change, and push directly to `main` as instructed by `CLAUDE.md`:

```powershell
git fetch origin
git rebase origin/main
# run relevant tests and guards
git push origin HEAD:main
```

Never force-push `main`. Keep commits small and descriptive. For Android releases, the shared signing key and APKs must pass `npm run guard:signing` before publishing; never edit `dist/app-version.json` by hand.

## Active claims

_No active claims._

Use this format for a temporary claim:

```text
- file: <path> | agent: <name> | claimed: <YYYY-MM-DD UTC> | reason: <short reason>
```
