import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Update policy for an existing brain: changes reach the default branch only
 * through pull requests, never through a direct push. Anyone may approve.
 * (During creation, brain-creator may push directly; that is not done here.)
 */

export interface SubmitOptions {
  /** PR title and first line of the commit message. */
  title: string;
  /** PR description and commit body: what changed and why. */
  body: string;
}

export interface SubmitResult {
  branch: string;
  base: string;
  commit: string;
  pushed: boolean;
  pull_request?: string;
  /** True when a new branch was created from the default branch and the working copy was switched back. */
  switched_back: boolean;
  message: string;
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", cwd, ...args]);
  return stdout.trim();
}

async function tryGit(cwd: string, ...args: string[]): Promise<string | undefined> {
  try {
    return await git(cwd, ...args);
  } catch {
    return undefined;
  }
}

export function branchSlug(title: string): string {
  const slug = title
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/, "");
  return slug || "update";
}

async function defaultBranch(top: string, current: string): Promise<string> {
  const ref = await tryGit(top, "symbolic-ref", "--short", "refs/remotes/origin/HEAD");
  if (ref) return ref.replace(/^origin\//, "");
  const remote = await tryGit(top, "ls-remote", "--symref", "origin", "HEAD");
  const m = remote && /ref: refs\/heads\/(\S+)\s+HEAD/.exec(remote);
  if (m) return m[1]!;
  for (const name of ["main", "master"]) {
    if (await tryGit(top, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`)) return name;
  }
  return current;
}

/**
 * Commits the brain's pending changes to a branch, pushes it and opens a pull
 * request against the default branch.
 * - On the default branch: creates `brain/<title>` and switches back afterwards,
 *   so the next change starts clean from the default branch.
 * - On another branch (e.g. a feature branch, when the brain lives inside the
 *   code repository): commits there, so the change travels in that branch's PR.
 * Only files under the brain directory are committed. Never pushes the default branch.
 */
export async function submitChanges(brainRoot: string, opts: SubmitOptions): Promise<SubmitResult> {
  const top = await tryGit(brainRoot, "rev-parse", "--show-toplevel");
  if (!top) throw new Error("The brain is not inside a Git repository, so there is nothing to submit as a pull request.");
  const scope = path.relative(top, brainRoot) || ".";

  if (!(await git(top, "status", "--porcelain", "--", scope))) throw new Error("There are no brain changes to submit.");

  const current = await git(top, "rev-parse", "--abbrev-ref", "HEAD");
  const base = await defaultBranch(top, current);
  const onBase = current === base || current === "HEAD";

  let branch = current;
  if (onBase) {
    const stem = `brain/${branchSlug(opts.title)}`;
    branch = stem;
    for (let i = 2; await tryGit(top, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`); i++) branch = `${stem}-${i}`;
    await git(top, "switch", "-c", branch);
  }

  let result: Omit<SubmitResult, "switched_back">;
  try {
    if (branch === base) throw new Error(`Refusing to commit to the default branch (${base}).`);
    await git(top, "add", "-A", "--", scope);
    await git(top, "commit", "-m", opts.title, "-m", opts.body, "--only", "--", scope);
    const commit = await git(top, "rev-parse", "--short", "HEAD");

    if (!(await tryGit(top, "remote", "get-url", "origin"))) {
      result = {
        branch, base, commit, pushed: false,
        message: `Committed on branch ${branch}, but the repository has no 'origin' remote: push it and open a pull request manually.`,
      };
    } else {
      await git(top, "push", "-u", "origin", branch);
      const pr = await openPullRequest(top, branch, base, opts);
      result = {
        branch, base, commit, pushed: true, pull_request: pr,
        message: pr
          ? `Pull request ready for review: ${pr}`
          : `Branch ${branch} pushed, but the pull request could not be opened automatically (is the GitHub CLI 'gh' installed and authenticated?). Open it against ${base}.`,
      };
    }
  } catch (e) {
    if (onBase) await tryGit(top, "switch", base);
    throw e;
  }
  const switchedBack = onBase ? (await tryGit(top, "switch", base)) !== undefined : false;
  return { ...result, switched_back: switchedBack };
}

async function openPullRequest(cwd: string, branch: string, base: string, opts: SubmitOptions): Promise<string | undefined> {
  try {
    const { stdout } = await run("gh", ["pr", "view", branch, "--json", "url", "--jq", ".url"], { cwd });
    if (stdout.trim()) return stdout.trim();
  } catch {
    /* no PR for this branch yet */
  }
  try {
    const { stdout } = await run(
      "gh",
      ["pr", "create", "--base", base, "--head", branch, "--title", opts.title, "--body", opts.body],
      { cwd },
    );
    return stdout.trim().split(/\s+/).find((s) => s.startsWith("http")) ?? stdout.trim();
  } catch {
    return undefined;
  }
}
