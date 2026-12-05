---
name: create
description: Creates the project's "brain", the source of truth about its domain and business rules. Offers to create a GitHub repository for the brain, connect to an existing brain or create it locally, and then drives the extraction of the business model from the code, with a few questions for the user.
argument-hint: "[optional focus, e.g. billing]"
disable-model-invocation: true
---

# Brain setup and creation

Talk to the user in their language, briefly.

This skill uses two MCP servers:
- **brain** (`brain` plugin): where the brain is and everything that reads or writes it (`brain_status`,
  `connect_brain`, `init_brain`, `save_document`...). It maintains the brain afterwards.
- **brain-creator** (this plugin): code analysis and questions for the user, only during creation.

**Main rule: nothing is created, cloned or changed before the user chooses an option and authorizes it.**
Steps 0 and 1 only read.

## 0. Prerequisites

Check that the tools of both servers are available (e.g. `brain_status` and `analyze_repository`).
- Without the `brain` tools: explain that the `brain` plugin is required (it maintains the brain once created),
  ask the user to install it (`/plugin install brain@brain-creator`) and stop.
- Without the `brain-creator` tools: ask the user to run `/mcp` (or `/reload-plugins`) and try again.

## 1. Check the current state

Call `brain_status` and follow its `state` field:

| state | What to do |
|---|---|
| `not_configured` | Step 2 (choose an option). |
| `missing` | The project already points to a brain on GitHub (`remote`) that is not on this machine. Go to step 3B using that `remote`, without asking which repository. |
| `not_initialized` | The linked directory exists but is not a brain. Ask whether it may be initialized (`init_brain`); then step 4. |
| `outdated_format` | The brain exists in an older format. Explain that `init_brain` upgrades it (one folder per concept) and that the upgrade goes out as a pull request; ask for permission, upgrade, `submit_changes`, then treat it as `has_content`. |
| `empty` | Setup is done, content is missing: step 4. |
| `has_content` | The brain already exists. Say where it is and summarize it. Ask whether the user wants to continue the creation (step 4, useful if it was interrupted) or prefers to maintain what exists with `/brain:maintain`. In the latter case, stop. |

For the project name, use the `name` from the manifest (package.json, pyproject.toml etc.) or the directory name.
Only ask if it is not obvious.

## 2. Choose an option

Ask with options (use the multiple-choice question tool if available; otherwise a numbered list):

> Where should this project's brain live?
> 1. **New GitHub repository**: a repository of its own for the brain, shareable with the team.
> 2. **Connect to an existing brain**: a GitHub repository or a directory that already holds a brain.
> 3. **Locally, in this repository**: a `brain/` directory committed with the code.
> 4. **None**: do not set it up now.

If the user picks **None**, or declines all options, reply in one line that nothing was created and **stop**.

## 3. Carry out the option

If the user declines the authorization within an option, offer the remaining options from step 2 once.
If they decline again, stop as with **None**.

### 3A. New GitHub repository

1. Check that `gh` is installed and authenticated (`gh auth status`). If not, explain that `gh auth login` is
   needed and offer the other options.
2. Build the proposal: owner = the `gh` user (`gh api user --jq .login`), unless they name an organization;
   name = `<project>-brain`; visibility **private**.
3. **Ask for explicit authorization**, showing exactly what will happen, for example:
   "May I create the private repository `owner/project-brain` on GitHub, clone it into `brain/` (ignored by this
   project's Git) and push the brain to its default branch while we create it?" Accept changes to name, owner and
   visibility. This authorization covers the direct pushes made during creation (see the method's "Delivering the
   creation" section).
4. Once authorized:
   ```bash
   gh repo create <owner>/<name> --private --description "Brain of the <project> project"
   gh repo clone <owner>/<name> brain
   ```
   Then call `connect_brain` (mode `github`, path `brain`, remote `<owner>/<name>`) and `init_brain` (project),
   and push the structure:
   ```bash
   git -C brain add -A && git -C brain commit -m "Initial brain structure" && git -C brain push -u origin HEAD
   ```
   Use `--public` only if the user asked for it. If `brain/` already exists in the project, agree on another path.

### 3B. Connect to an existing brain

1. Ask which brain, unless step 1 already gave the `remote`: a GitHub repository (`owner/name` or URL) or a
   local directory.
2. **GitHub:** ask for permission to clone it into `brain/`, run `gh repo clone <owner>/<name> brain` (or
   `git clone <url> brain`) and call `connect_brain` with mode `github`.
   **Local directory:** `connect_brain` with mode `local` and the path.
3. Call `brain_status`. If it reports `not_initialized`, the repository is not a brain: ask whether to initialize
   it (`init_brain`) or cancel. To cancel, undo only what this skill created and stop.
4. If it reports `has_content`, connecting was the goal: show the summary, point to `/brain:maintain` for
   day-to-day work and ask whether the user still wants to run the creation (step 4). If not, stop with step 5.

### 3C. Locally, in this repository

Confirm the path (default `brain/`) and ask for permission to create the directory. Then call `connect_brain`
(mode `local`) and `init_brain` (project).

After any option, say that `.brain.json` was created at the project root and that it is worth committing: it is
how other team members connect to the same brain. Do not commit `.brain.json` or any other project file yourself:
the user decides when. Brain content is delivered as described in the method ("Delivering the creation").

## 4. Build the brain

Read the method in `${CLAUDE_SKILL_DIR}/method.md` and follow it from Phase 0.
Focus of this session, if the user gave one: `$ARGUMENTS`. With a focus, start with that area and map the other
contexts only as much as needed to delimit it. The user may stop at any time: drafts are already a valid result.

## 5. Wrap up

End with a short summary:
- where the brain is (path and, if any, the GitHub repository);
- what was created or changed in this session;
- pending items: open questions, drafts, and commits or pushes the user preferred not to do;
- that from now on maintenance is done with `/brain:maintain`, through pull requests that anyone can approve,
  and that this plugin can even be uninstalled.
