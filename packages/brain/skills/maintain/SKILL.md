---
name: maintain
description: Maintains the project's "brain", the source of truth about its domain and business rules. Incorporates feedback and new knowledge, reviews drafts with the user, detects documents that drifted from the code and answers business questions. Use when the user wants to correct, update, review or query the brain.
argument-hint: "[what to change or check, e.g. 'the cancellation window is now 7 days']"
---

# Brain maintenance

Talk to the user in their language, briefly.

1. Check that the tools of this plugin's `brain` MCP server are available (e.g. `brain_status`).
   If they are not, ask the user to run `/mcp` (or `/reload-plugins`) and try again.
2. If `brain_status` reports:
   - `not_configured`: ask whether the user wants to **connect** this project to an existing brain.
     - Brain on GitHub: ask for permission and clone it (`gh repo clone <owner>/<name> brain`), then call
       `connect_brain` with mode `github`.
     - Local directory: `connect_brain` with mode `local` and the path.
     - To **create** a new brain from the code, point to the `brain-creator` plugin (`/brain-creator:create`).
       This skill does not create brains.
     - If the user does not want to connect, stop.
   - `missing`: the project already points to a brain on GitHub (`remote`) that is not on this machine. Ask for
     permission to clone it into the given `brain` path and continue.
3. Read the method in `${CLAUDE_SKILL_DIR}/maintenance.md` and follow it.
4. The user's request for this call, if any: `$ARGUMENTS`.
