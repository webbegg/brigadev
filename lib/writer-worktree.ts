// Writer worktrees (infinitary-borrowings S10). With `subagents.writerWorktree: true` in brigadev.json, a writer runs in
// its own detached worktree `.worktrees/writer-<runId>` made from the parent's HEAD, with the parent's ignored
// dependencies (`subagents.writerWorktreeLinks`, default node_modules) linked in. When it ends, the host removes the
// links, stages everything, saves `git diff --cached --binary HEAD` as `patch.diff`, reports the paths outside the
// writer's surfaces, and removes the worktree. The parent applies the patch itself: the writer never commits or merges.

import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { isWithinSurfaces } from "./edit-surfaces.ts";
import { type ExecFn, parsePorcelain } from "./worktree-snapshot.ts";

export const WORKTREES = ".worktrees";
const GIT_TIMEOUT_MS = 60_000;
/** A patch this large is still saved; the note says so. */
export const LARGE_PATCH_BYTES = 1_000_000;

export interface WriterWorktreeSettings {
	enabled: boolean;
	links: string[];
	invalid: string[];
}

/** `subagents.writerWorktree` (a boolean, default false) and `subagents.writerWorktreeLinks` (repo-relative paths, default node_modules). */
export function writerWorktreeSettings(settings: unknown): WriterWorktreeSettings {
	const sub = (settings as { subagents?: { writerWorktree?: unknown; writerWorktreeLinks?: unknown } } | undefined)?.subagents;
	const invalid: string[] = [];
	if (sub?.writerWorktree !== undefined && typeof sub.writerWorktree !== "boolean") invalid.push("subagents.writerWorktree: not a boolean");
	let links = ["node_modules"];
	if (sub?.writerWorktreeLinks !== undefined) {
		if (!Array.isArray(sub.writerWorktreeLinks)) invalid.push("subagents.writerWorktreeLinks: not a list");
		else {
			links = [];
			sub.writerWorktreeLinks.forEach((link: unknown, i: number) => {
				if (typeof link !== "string" || !link.trim() || isAbsolute(link) || link.split(/[\\/]/).includes("..")) invalid.push(`subagents.writerWorktreeLinks[${i}]: not a repo-relative path`);
				else links.push(link.trim().replace(/\/+$/, ""));
			});
		}
	}
	return { enabled: sub?.writerWorktree === true, links, invalid };
}

/** A writer whose surfaces point into an existing `.worktrees/` checkout already works on its own branch: it runs as before. */
export function exemptFromWorktree(surfaces: readonly string[]): boolean {
	return surfaces.some((surface) => surface.replace(/^\.\//, "").startsWith(`${WORKTREES}/`));
}

const git = (exec: ExecFn, cwd: string, ...args: string[]) => exec("git", args, { cwd, timeout: GIT_TIMEOUT_MS });

/** The parent's uncommitted paths, split by the writer's surfaces: inside ones refuse the launch, outside ones are named. */
export async function dirtySurfaces(exec: ExecFn, root: string, surfaces: readonly string[]): Promise<{ inside: string[]; outside: string[] }> {
	const status = await git(exec, root, "status", "--porcelain=v1", "-z", "--untracked-files=all");
	const paths = status.code === 0 ? parsePorcelain(status.stdout) : [];
	const inside = paths.filter((path) => isWithinSurfaces(path, surfaces));
	return { inside, outside: paths.filter((path) => !inside.includes(path)) };
}

/** Adds `.worktrees/` to the repository's exclude file (also from a linked worktree) when it is not there. */
async function excludeWorktrees(exec: ExecFn, root: string): Promise<void> {
	const out = await git(exec, root, "rev-parse", "--git-path", "info/exclude");
	if (out.code !== 0) return;
	const file = resolve(root, out.stdout.trim());
	const current = existsSync(file) ? readFileSync(file, "utf8") : "";
	if (current.split(/\r?\n/).includes(`${WORKTREES}/`)) return;
	mkdirSync(dirname(file), { recursive: true });
	appendFileSync(file, `${current && !current.endsWith("\n") ? "\n" : ""}${WORKTREES}/\n`);
}

/** Creates `.worktrees/writer-<runId>` detached at HEAD and links each existing `links` path into it. */
export async function createWriterWorktree(exec: ExecFn, root: string, runId: string, links: readonly string[]): Promise<{ dir: string } | { error: string }> {
	try {
		await excludeWorktrees(exec, root);
		const dir = join(root, WORKTREES, `writer-${runId}`);
		const added = await git(exec, root, "worktree", "add", "--detach", "-q", dir, "HEAD");
		if (added.code !== 0) return { error: `git worktree add failed: ${added.stderr.trim().split("\n")[0]}` };
		try {
			for (const link of links) {
				const source = join(root, link);
				const target = join(dir, link);
				if (!existsSync(source) || existsSync(target)) continue;
				mkdirSync(dirname(target), { recursive: true });
				symlinkSync(source, target, statSync(source).isDirectory() ? "dir" : "file");
			}
		} catch (error) {
			// A worktree whose links failed is removed, never left registered.
			for (const link of links) {
				const target = join(dir, link);
				if (existsSync(target) && lstatSync(target).isSymbolicLink()) unlinkSync(target);
			}
			await removeWriterWorktree(exec, root, dir);
			throw error;
		}
		return { dir };
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

/** Removes the worktree (its changes too); never follows the links into their sources. */
export async function removeWriterWorktree(exec: ExecFn, root: string, dir: string): Promise<void> {
	await git(exec, root, "worktree", "remove", "--force", dir);
	if (existsSync(dir)) await git(exec, root, "worktree", "prune");
}

export interface WriterPatch {
	patchPath: string;
	stat: string;
	/** Changed paths outside the writer's allowed edit surfaces. */
	outsideSurfaces: string[];
	bytes: number;
}

/** Removes the links, saves the staged diff against HEAD as `patch.diff`, lists outside paths, and removes the worktree. */
export async function finishWriterWorktree(
	exec: ExecFn,
	root: string,
	dir: string,
	options: { links: readonly string[]; surfaces: readonly string[]; artifactsDir?: string },
): Promise<WriterPatch | { error: string }> {
	try {
		for (const link of options.links) {
			const target = join(dir, link);
			if (existsSync(target) && lstatSync(target).isSymbolicLink()) unlinkSync(target);
		}
		const added = await git(exec, dir, "add", "-A");
		if (added.code !== 0) return { error: `git add failed: ${added.stderr.trim().split("\n")[0]}` };
		const outDir = options.artifactsDir ?? join(tmpdir(), `brigadev-${dir.split(/[\\/]/).pop()}`);
		mkdirSync(outDir, { recursive: true });
		const patchPath = join(outDir, "patch.diff");
		const diff = await git(exec, dir, "diff", "--cached", "--binary", `--output=${patchPath}`, "HEAD");
		if (diff.code !== 0) return { error: `git diff failed: ${diff.stderr.trim().split("\n")[0]}` };
		// --no-renames: a rename lists both paths, so a file moved in from outside the surfaces is reported.
		const names = await git(exec, dir, "diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD");
		const stat = await git(exec, dir, "diff", "--cached", "--stat", "HEAD");
		const paths = names.stdout.split("\0").filter(Boolean);
		return { patchPath, stat: stat.stdout.trim().split("\n").at(-1) ?? "", outsideSurfaces: paths.filter((path) => !isWithinSurfaces(path, options.surfaces)), bytes: statSync(patchPath).size };
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	} finally {
		await removeWriterWorktree(exec, root, dir);
	}
}

/** What the parent reads after the writer's own report. */
export function worktreeNote(patch: WriterPatch, missingInWorktree: readonly string[]): string {
	const lines = [`Writer worktree: the changes are a patch, not in your tree. Patch: ${patch.patchPath} (${patch.stat || "no changes"}). Review it, then \`git apply ${patch.patchPath}\`.`];
	if (patch.bytes > LARGE_PATCH_BYTES) lines.push(`The patch is over 1 MB (${patch.bytes} bytes).`);
	if (missingInWorktree.length) lines.push(`Uncommitted in your tree, so not in the worktree: ${missingInWorktree.join(", ")}`);
	return lines.join("\n");
}
