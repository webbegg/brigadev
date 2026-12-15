// Writer worktrees through the subagent tool (infinitary-borrowings S10), with a fake JSON child that runs file
// operations from its task: the patch comes back in the run folder, also when the launch is aborted, and the outside
// paths reach the launch's outside-surfaces report.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { createFakeCtx, createFakePi } from "./helpers/fake-pi.ts";
import { installPiStubs } from "./helpers/pi-stubs-loader.ts";

// The task carries base64 JSON ops after "OPS:": write a file, run git, leave a marker, wait.
const CHILD = `
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";
const line = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } };
const m = /OPS:([A-Za-z0-9+/=]+)/.exec(String(process.argv.at(-1)));
for (const op of m ? JSON.parse(Buffer.from(m[1], "base64").toString()) : []) {
  if (op.write) { fs.mkdirSync(path.dirname(op.write), { recursive: true }); fs.writeFileSync(op.write, op.text); }
  if (op.git) execFileSync("git", op.git, { stdio: "ignore" });
  if (op.marker) fs.writeFileSync(op.marker, process.cwd());
  if (op.wait) await new Promise((r) => setTimeout(r, op.wait));
}
const info = JSON.stringify({ cwd: process.cwd(), noEvidence: process.env.BRIGADEV_NO_EVIDENCE ?? null });
line({ type: "session", version: 3, id: "fake", timestamp: new Date().toISOString(), cwd: process.cwd() });
line({ type: "agent_start" });
line({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "INFO" + info }], provider: "p", model: "m", usage, stopReason: "stop" } });
line({ type: "agent_end", messages: [], willRetry: false });
line({ type: "agent_settled", aborted: false });
`;

let root: string, repo: string, childScript: string, extension: (pi: any) => void, uninstall: () => void;
const saved = { ...process.env };
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
const ops = (list: unknown[]) => `OPS:${Buffer.from(JSON.stringify(list)).toString("base64")}`;
const text = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join("\n");
const worktreeCount = () => git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;
const runsDir = () => path.join(process.env.BRIGADEV_HOME!, "repo", "runs");
const worker = (task: string, surfaces: string[]) => ({ agent: "brigadev-worker", task, reason: "Risk: concurrency (test)", allowedEditSurfaces: surfaces });

before(async () => {
	for (const k of Object.keys(process.env)) if (k.startsWith("BRIGADEV_")) delete process.env[k];
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "worktree-launch-")));
	process.env.BRIGADEV_HOME = path.join(root, "home");
	process.env.PI_CODING_AGENT_DIR = path.join(root, "agent");
	fs.mkdirSync(process.env.PI_CODING_AGENT_DIR, { recursive: true });
	fs.writeFileSync(path.join(process.env.PI_CODING_AGENT_DIR, "brigadev.json"), JSON.stringify({ subagents: { writerWorktree: true } }));
	repo = path.join(root, "repo");
	fs.mkdirSync(path.join(repo, "src"), { recursive: true });
	fs.mkdirSync(path.join(repo, "docs"));
	git("init", "-q", "-b", "feat/x");
	fs.writeFileSync(path.join(repo, "src", "keep.ts"), "keep\n");
	fs.writeFileSync(path.join(repo, "docs", "readme.md"), "docs\n");
	git("add", "-A");
	git("commit", "-q", "-m", "init");
	childScript = path.join(root, "child.mjs");
	fs.writeFileSync(childScript, CHILD);
	uninstall = installPiStubs();
	extension = (await import("../extensions/subagents.ts")).default;
});
after(() => {
	uninstall();
	for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
	Object.assign(process.env, saved);
	fs.rmSync(root, { recursive: true, force: true });
});

async function launch(params: object, signal?: AbortSignal) {
	const savedArgv1 = process.argv[1];
	process.argv[1] = childScript;
	const pi = createFakePi();
	extension(pi);
	(pi as any).exec = async (command: string, args: string[], options: { cwd: string }) => {
		try {
			return { stdout: execFileSync(command, args, { cwd: options.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "", code: 0, killed: false };
		} catch (error: any) {
			return { stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? ""), code: typeof error.status === "number" ? error.status : 1, killed: false };
		}
	};
	const ctx = createFakeCtx({ cwd: repo, hasUI: false, idle: true });
	await pi.fire("session_start", { reason: "startup" }, ctx);
	try {
		return await pi.tool("subagent").execute("t", params, signal, undefined, ctx);
	} finally {
		await pi.fire("session_shutdown", {}, ctx);
		process.argv[1] = savedArgv1;
	}
}

describe("a writer in its worktree, through the subagent tool", () => {
	it("runs in .worktrees/writer-<id> without evidence, returns the patch from its run folder, and reports outside paths", { timeout: 60_000 }, async () => {
		const r = await launch(worker(`task ${ops([{ write: "src/new.ts", text: "new\n" }, { write: "docs/readme.md", text: "outside\n" }])}`, ["src/**"]));
		const out = text(r);
		const info = JSON.parse(/INFO(\{.*?\})/.exec(out)![1]);
		assert.match(info.cwd, /\.worktrees\/writer-[0-9a-f]{8}$/);
		assert.equal(info.noEvidence, "1");
		const patch = /Patch: (\S+) /.exec(out)![1];
		assert.ok(patch.startsWith(runsDir()), patch);
		assert.deepEqual(r.details.outsideSurfaces, ["docs/readme.md"]);
		assert.match(out, /Warnings: files changed outside the writers' allowed edit surfaces: docs\/readme\.md/);
		assert.ok(!fs.existsSync(info.cwd));
		assert.equal(worktreeCount(), 1);
		assert.equal(git("status", "--porcelain"), "", "the parent tree is untouched until it applies the patch");
	});

	it("x twice in the Agents viewer cancels one writer: its patch is saved, the other task finishes (#181)", { timeout: 60_000 }, async () => {
		const marker = path.join(root, "started-181");
		const savedArgv1 = process.argv[1];
		process.argv[1] = childScript;
		const pi = createFakePi();
		extension(pi);
		(pi as any).exec = async (command: string, args: string[], options: { cwd: string }) => {
			try {
				return { stdout: execFileSync(command, args, { cwd: options.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "", code: 0, killed: false };
			} catch (error: any) {
				return { stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? ""), code: typeof error.status === "number" ? error.status : 1, killed: false };
			}
		};
		const ctx: any = createFakeCtx({ cwd: repo, hasUI: true, idle: true });
		ctx.mode = "tui";
		let viewer: any;
		let closed: Promise<void> | undefined;
		ctx.ui.custom = (factory: any) => {
			const theme = { fg: (_tone: string, s: string) => s, bold: (s: string) => s };
			closed = new Promise<void>((resolve) => (viewer = factory({ requestRender() {}, terminal: { rows: 30, columns: 160 } }, theme, {}, resolve)));
			return closed;
		};
		await pi.fire("session_start", { reason: "startup" }, ctx);
		try {
			const pending = pi.tool("subagent").execute(
				"t",
				{ tasks: [worker(`slow ${ops([{ write: "src/slow.ts", text: "s\n" }, { marker }, { wait: 30_000 }])}`, ["src/slow.ts"]), worker(`fast ${ops([{ write: "src/fast.ts", text: "f\n" }])}`, ["src/fast.ts"])] },
				undefined,
				undefined,
				ctx,
			);
			let ended: unknown;
			pending.then(
				(r: any) => (ended = text(r)),
				(e: Error) => (ended = e.message),
			);
			for (let waited = 0; !fs.existsSync(marker); waited += 50) {
				if (ended !== undefined || waited > 20_000) assert.fail(`the slow writer never started: ${String(ended)}`);
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			// The viewer's command resolves when the viewer closes.
			const viewerDone = pi.commands.get("brigadev:runs")!.handler("", ctx);
			assert.ok(viewer, "the viewer opened");
			// Select the slow writer's row by its text (the selected row starts with ›).
			const screen = () => viewer.render(160).join("\n");
			const selectedRow = () => screen().split("\n").find((l: string) => l.startsWith("›")) ?? "";
			for (let i = 0; i < 5 && !/slow/.test(selectedRow()); i++) viewer.handleInput("j");
			assert.match(selectedRow(), /slow/);
			viewer.handleInput("x");
			assert.match(screen(), /x again/, "the first x asks for a second");
			viewer.handleInput("x");
			const r = await pending;
			const out = text(r);
			const slow = r.details.results.find((res: any) => /slow/.test(res.task));
			const fast = r.details.results.find((res: any) => /fast/.test(res.task));
			assert.equal(slow.cancelled, true, out);
			assert.equal(slow.cancelledBy, "user", out);
			assert.ok(!fast.cancelled && fast.exitCode === 0, out);
			const patch = /Patch: (\S+) /.exec(slow.note ?? "")?.[1];
			assert.ok(patch?.startsWith(runsDir()), slow.note);
			assert.match(fs.readFileSync(patch!, "utf8"), /src\/slow\.ts/);
			assert.equal(worktreeCount(), 1);
			viewer.handleInput("q");
			await closed;
			await viewerDone;
		} finally {
			// A failed assertion must not leave the viewer's repaint timer running.
			viewer?.handleInput("q");
			await pi.fire("session_shutdown", {}, ctx);
			process.argv[1] = savedArgv1;
		}
	});

	it("an aborted launch still saves the patch in the run folder and names it", { timeout: 60_000 }, async () => {
		const marker = path.join(root, "started");
		const controller = new AbortController();
		const pending = launch(worker(`task ${ops([{ write: "src/cancel.ts", text: "c\n" }, { marker }, { wait: 20_000 }])}`, ["src/**"]), controller.signal);
		while (!fs.existsSync(marker)) await new Promise((resolve) => setTimeout(resolve, 50));
		controller.abort();
		const error: Error = await pending.then(
			() => assert.fail("an aborted launch throws"),
			(e: Error) => e,
		);
		const patch = /Patch: (\S+) /.exec(error.message)?.[1];
		assert.ok(patch, error.message);
		assert.ok(patch.startsWith(runsDir()), patch);
		assert.match(fs.readFileSync(patch, "utf8"), /src\/cancel\.ts/);
		assert.equal(worktreeCount(), 1);
	});
});
