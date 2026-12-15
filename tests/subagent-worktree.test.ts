// Writer worktrees (infinitary-borrowings S10): with `subagents.writerWorktree: true`, a writer runs in its own detached
// worktree from HEAD with the parent's dependencies linked in, and the parent gets back a patch to apply itself.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { recordsEvidence } from "../lib/evidence.ts";
import {
	createWriterWorktree,
	dirtySurfaces,
	exemptFromWorktree,
	finishWriterWorktree,
	removeWriterWorktree,
	worktreeNote,
	writerWorktreeSettings,
} from "../lib/writer-worktree.ts";
import type { ExecFn } from "../lib/worktree-snapshot.ts";

const exec: ExecFn = async (command, args, options) => {
	try {
		return { stdout: execFileSync(command, args, { cwd: options.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "", code: 0 };
	} catch (error: any) {
		return { stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? ""), code: error.status ?? 1 };
	}
};

describe("writerWorktreeSettings", () => {
	it("is off by default and links node_modules when on", () => {
		assert.deepEqual(writerWorktreeSettings({}), { enabled: false, links: ["node_modules"], invalid: [] });
		assert.deepEqual(writerWorktreeSettings({ subagents: { writerWorktree: true } }), { enabled: true, links: ["node_modules"], invalid: [] });
		assert.deepEqual(writerWorktreeSettings({ subagents: { writerWorktree: true, writerWorktreeLinks: ["node_modules", "vendor/cache"] } }).links, ["node_modules", "vendor/cache"]);
	});
	it("ignores and lists invalid links", () => {
		const s = writerWorktreeSettings({ subagents: { writerWorktree: true, writerWorktreeLinks: ["/abs", "../up", "", 3, "ok"] } });
		assert.deepEqual(s.links, ["ok"]);
		assert.equal(s.invalid.length, 4);
		assert.deepEqual(writerWorktreeSettings({ subagents: { writerWorktree: "yes" } }).invalid, ["subagents.writerWorktree: not a boolean"]);
	});
});

describe("exemptFromWorktree", () => {
	it("is true for a writer whose surfaces point into an existing .worktrees/ checkout", () => {
		assert.equal(exemptFromWorktree([".worktrees/fix/tests/a.test.ts"]), true);
		assert.equal(exemptFromWorktree(["./.worktrees/fix/tests/**"]), true);
		assert.equal(exemptFromWorktree(["src/**"]), false);
		assert.equal(exemptFromWorktree([]), false);
	});
});

describe("recordsEvidence", () => {
	it("is off in a writer worktree (BRIGADEV_NO_EVIDENCE=1)", () => {
		assert.equal(recordsEvidence({}), true);
		assert.equal(recordsEvidence({ BRIGADEV_CHILD: "1", BRIGADEV_NO_EVIDENCE: "1" }), false);
	});
	it("is ignored in the parent session, so it cannot hide the parent's evidence", () => {
		assert.equal(recordsEvidence({ BRIGADEV_NO_EVIDENCE: "1" }), true);
	});
});

describe("a writer worktree end to end (real git)", () => {
	let dir: string, repo: string;
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	const write = (root: string, path: string, text: string | Buffer = "x\n") => {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), text);
	};

	before(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), "writer-worktree-")));
		repo = join(dir, "repo");
		mkdirSync(repo);
		git("init", "-q", "-b", "main");
		write(repo, ".gitignore", "node_modules/\n");
		write(repo, "src/keep.ts", "keep\n");
		write(repo, "src/old.ts", "old\n");
		write(repo, "docs/readme.md", "docs\n");
		git("add", "-A");
		git("commit", "-q", "-m", "init");
		write(repo, "node_modules/dep/index.js", "module.exports = 42;\n");
	});
	after(() => rmSync(dir, { recursive: true, force: true }));

	it("creates a detached worktree from HEAD with the dependencies linked and .worktrees/ excluded", async () => {
		const wt = await createWriterWorktree(exec, repo, "run1", ["node_modules", "missing"]);
		assert.ok("dir" in wt, JSON.stringify(wt));
		assert.equal(wt.dir, join(repo, ".worktrees", "writer-run1"));
		assert.equal(readFileSync(join(wt.dir, "src", "keep.ts"), "utf8"), "keep\n");
		assert.ok(lstatSync(join(wt.dir, "node_modules")).isSymbolicLink());
		assert.ok(!existsSync(join(wt.dir, "missing")), "a link whose source is absent is skipped");
		assert.match(readFileSync(join(repo, ".git", "info", "exclude"), "utf8"), /^\.worktrees\/$/m);
		assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }), "", "the parent tree stays clean");
		// A check in the worktree imports the linked dependency.
		assert.equal(execFileSync(process.execPath, ["-e", "process.stdout.write(String(require('dep')))"], { cwd: wt.dir, encoding: "utf8" }), "42");
		await removeWriterWorktree(exec, repo, wt.dir);
	});

	it("returns a patch with new, deleted and binary files, reports writes outside the surfaces, and removes the worktree", async () => {
		const wt = await createWriterWorktree(exec, repo, "run2", ["node_modules"]);
		assert.ok("dir" in wt);
		write(wt.dir, "src/new.ts", "new\n");
		unlinkSync(join(wt.dir, "src", "old.ts"));
		write(wt.dir, "src/logo.bin", Buffer.from([0, 1, 2, 255]));
		write(wt.dir, "docs/readme.md", "outside the surfaces\n");
		const artifacts = join(dir, "artifacts");
		const done = await finishWriterWorktree(exec, repo, wt.dir, { links: ["node_modules"], surfaces: ["src/**"], artifactsDir: artifacts });
		assert.ok(!("error" in done), JSON.stringify(done));
		assert.equal(done.patchPath, join(artifacts, "patch.diff"));
		const patch = readFileSync(done.patchPath, "utf8");
		for (const path of ["src/new.ts", "src/old.ts", "src/logo.bin", "docs/readme.md"]) assert.ok(patch.includes(path), `${path} in the patch`);
		assert.ok(patch.includes("GIT binary patch"), "binary content is carried");
		assert.ok(!patch.includes("node_modules"), "the linked dependencies never enter the patch");
		assert.deepEqual(done.outsideSurfaces, ["docs/readme.md"]);
		assert.ok(!worktreeNote(done, []).includes("docs/readme.md"), "outside paths are the launch's Warnings line, not the note");
		assert.ok(!done.outsideSurfaces.some((p) => p.startsWith("node_modules")));
		assert.match(done.stat, /4 files changed/);
		assert.ok(!existsSync(wt.dir), "the worktree is removed");
		assert.ok(!execFileSync("git", ["worktree", "list"], { cwd: repo, encoding: "utf8" }).includes("writer-run2"));
		execFileSync("git", ["apply", "--check", done.patchPath], { cwd: repo });
	});

	it("a rename out of a path outside the surfaces reports that path", async () => {
		const wt = await createWriterWorktree(exec, repo, "run-mv", []);
		assert.ok("dir" in wt);
		execFileSync("git", ["mv", "docs/readme.md", "src/readme.md"], { cwd: wt.dir });
		const done = await finishWriterWorktree(exec, repo, wt.dir, { links: [], surfaces: ["src/**"], artifactsDir: join(dir, "artifacts-mv") });
		assert.ok(!("error" in done), JSON.stringify(done));
		assert.deepEqual(done.outsideSurfaces, ["docs/readme.md"]);
	});

	it("a failed link step removes the worktree it just added", async () => {
		// HEAD has a file `cfg`; the project replaced it with a folder `cfg/x`, so linking cfg/x into the worktree fails.
		write(repo, "cfg", "x\n");
		git("add", "cfg");
		git("commit", "-q", "-m", "cfg");
		rmSync(join(repo, "cfg"));
		mkdirSync(join(repo, "cfg", "x"), { recursive: true });
		const made = await createWriterWorktree(exec, repo, "leak", ["cfg/x"]);
		rmSync(join(repo, "cfg"), { recursive: true, force: true });
		git("checkout", "--", "cfg");
		assert.ok("error" in made, JSON.stringify(made));
		assert.ok(!existsSync(join(repo, ".worktrees", "writer-leak")));
		assert.ok(!execFileSync("git", ["worktree", "list"], { cwd: repo, encoding: "utf8" }).includes("writer-leak"));
	});

	it("removal also works for a run that failed or was cancelled before finishing", async () => {
		const wt = await createWriterWorktree(exec, repo, "run3", ["node_modules"]);
		assert.ok("dir" in wt);
		write(wt.dir, "src/half.ts", "half\n");
		await removeWriterWorktree(exec, repo, wt.dir);
		assert.ok(!existsSync(wt.dir));
		assert.ok(existsSync(join(repo, "node_modules", "dep", "index.js")), "removing the worktree never touches the linked source");
	});

	it("two parallel writers get two worktrees", async () => {
		const [a, b] = await Promise.all([createWriterWorktree(exec, repo, "pa", []), createWriterWorktree(exec, repo, "pb", [])]);
		assert.ok("dir" in a && "dir" in b);
		assert.notEqual(a.dir, b.dir);
		await Promise.all([removeWriterWorktree(exec, repo, a.dir), removeWriterWorktree(exec, repo, b.dir)]);
	});

	it("splits the parent's uncommitted changes into those inside the surfaces (refused) and outside (named)", async () => {
		write(repo, "src/keep.ts", "edited\n");
		write(repo, "docs/draft.md", "draft\n");
		assert.deepEqual(await dirtySurfaces(exec, repo, ["src/**"]), { inside: ["src/keep.ts"], outside: ["docs/draft.md"] });
		git("checkout", "--", "src/keep.ts");
		rmSync(join(repo, "docs", "draft.md"));
	});

	it("the note names the patch, its size, the outside writes, and the parent's changes missing from the worktree", () => {
		const note = worktreeNote({ patchPath: "/a/patch.diff", stat: " 2 files changed, 3 insertions(+)", outsideSurfaces: ["docs/x.md"], bytes: 2_000_000 }, ["notes.md"]);
		assert.match(note, /Patch: \/a\/patch\.diff/);
		assert.match(note, /git apply/);
		assert.match(note, /over 1 MB/);
		assert.match(note, /not in the worktree: notes\.md/);
	});
});
