import { LINK_FILE, resolveBrain, writeProjectLink } from "./config.js";
import { inspect } from "./status.js";
import { BrainStore } from "./store.js";
import { validateBrain } from "./validate.js";

export interface CliOptions {
  root: string;
  brainOverride?: string;
  mode?: string;
  path?: string;
  remote?: string;
  project?: string;
  description?: string;
}

/** Result of a command; `failed` sets the exit code (useful in CI). */
export interface CliResult {
  output: unknown;
  failed?: boolean;
}

export async function runCommand(command: string, o: CliOptions): Promise<CliResult> {
  switch (command) {
    case "status":
      return { output: await inspect(o.root, o.brainOverride) };

    case "validate": {
      const res = await resolveBrain(o.root, o.brainOverride);
      if (!res.found) throw new Error(res.reason);
      const issues = await validateBrain(new BrainStore(res.brainRoot), res.codeRoot);
      const errors = issues.filter((i) => i.level === "error");
      return { output: { errors, warnings: issues.filter((i) => i.level === "warning") }, failed: errors.length > 0 };
    }

    case "connect": {
      if (o.mode !== "local" && o.mode !== "github") throw new Error("--mode must be 'local' or 'github'.");
      const { link, gitignoreUpdated } = await writeProjectLink(o.root, { mode: o.mode, path: o.path, remote: o.remote });
      return { output: { file: LINK_FILE, link, gitignore_updated: gitignoreUpdated } };
    }

    case "init": {
      if (!o.project) throw new Error("--project is required.");
      const res = await resolveBrain(o.root, o.brainOverride);
      if (!res.found) throw new Error(`${res.reason} Run 'connect' first.`);
      return { output: { brain: res.brainRoot, created: await new BrainStore(res.brainRoot).init(o.project, o.description) } };
    }

    default:
      throw new Error(`Unknown command: ${command}. See --help.`);
  }
}
