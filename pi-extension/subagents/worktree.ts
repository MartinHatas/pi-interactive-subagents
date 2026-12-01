import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";

function ensureWorktreesIgnored(root: string, exclude: string): void {
  const isIgnored = () => {
    const result = spawnSync("git", ["-C", root, "check-ignore", "-q", "--", ".worktrees/"], { encoding: "utf8" });
    if (result.status === 0) return true;
    if (result.status === 1) return false;
    throw result.error ?? new Error(result.stderr.trim() || "Could not check the .worktrees ignore rule.");
  };
  if (isIgnored()) return;
  if (!readExclude(exclude).split(/\r?\n/).includes("/.worktrees/")) {
    mkdirSync(dirname(exclude), { recursive: true });
    appendFileSync(exclude, "\n/.worktrees/\n");
  }
  if (!isIgnored()) throw new Error("Git does not ignore .worktrees/. Check the repository's ignore rules before creating a worktree.");
}

function readExclude(path: string): string {
  try { return readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export function createIntentWorktree(cwd: string, name: string) {
  const git = (...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
  if (git("rev-parse", "--is-inside-work-tree") !== "true") throw new Error("Intent isolation requires a Git checkout.");
  const subdirectory = relative(realpathSync(git("rev-parse", "--show-toplevel")), realpathSync(cwd));
  const commit = git("rev-parse", "--verify", "HEAD^{commit}");
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "child";
  const id = `${slug}-${randomUUID().slice(0, 8)}`;
  // Git lists the main checkout first, including when invoked from a linked worktree.
  const [mainEntry, mainState] = git("worktree", "list", "--porcelain", "-z").split("\0");
  if (!mainEntry.startsWith("worktree ") || mainState === "bare") {
    throw new Error("A non-bare main checkout is required to store .worktrees/.");
  }
  const root = realpathSync(mainEntry.slice("worktree ".length));
  const destination = join(root, ".worktrees");
  const path = join(destination, id);
  const branch = `pi-intent/${id}`;
  mkdirSync(destination, { recursive: true });
  if (realpathSync(destination) !== destination) throw new Error(".worktrees/ must not be a symlink.");
  const commonDir = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  ensureWorktreesIgnored(root, join(commonDir, "info", "exclude"));
  git("worktree", "add", "-b", branch, "--", path, commit);
  return { path, cwd: join(path, subdirectory), branch };
}
