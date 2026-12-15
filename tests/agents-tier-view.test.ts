// /brigadev:agents and /brigadev:profile show the route for the current branch's risk tier when the profile has @T keys
// (#183): the same route a launch on this branch would take, and the tier it was read from.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { createFakeCtx, createFakePi } from "./helpers/fake-pi.ts";
import { installPiStubs } from "./helpers/pi-stubs-loader.ts";

let root: string, repo: string, uninstall: () => void, subagents: (pi: any) => void, profiles: (pi: any) => void;
const saved = { ...process.env };
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
const writeJson = (file: string, value: unknown) => fs.writeFileSync(path.join(process.env.PI_CODING_AGENT_DIR!, file), JSON.stringify(value));

before(async () => {
	for (const k of Object.keys(process.env)) if (k.startsWith("BRIGADEV_")) delete process.env[k];
	root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agents-tier-")));
	process.env.BRIGADEV_HOME = path.join(root, "home");
	process.env.PI_CODING_AGENT_DIR = path.join(root, "agent");
	fs.mkdirSync(process.env.PI_CODING_AGENT_DIR, { recursive: true });
	repo = path.join(root, "repo");
	fs.mkdirSync(repo);
	git("init", "-q", "-b", "main");
	fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
	git("add", "-A");
	git("commit", "-q", "-m", "init");
	git("checkout", "-q", "-b", "feat/x");
	fs.writeFileSync(path.join(repo, "b.ts"), "b\n");
	git("add", "-A");
	git("commit", "-q", "-m", "b");
	// rigor careful makes this branch T2 whatever its paths.
	writeJson("brigadev.json", { rigor: "careful" });
	writeJson("brigadev-profiles.json", { version: 1, active: "p", profiles: { p: { "brigadev-worker": "a/plain", "brigadev-worker@T2": "a/tier2" } } });
	uninstall = installPiStubs();
	subagents = (await import("../extensions/subagents.ts")).default;
	profiles = (await import("../extensions/profiles.ts")).default;
});
after(() => {
	uninstall();
	for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
	Object.assign(process.env, saved);
	fs.rmSync(root, { recursive: true, force: true });
});

let execCalls = 0;
let execRejects = false;

function run(extension: (pi: any) => void, command: string, args = "", cwd = repo) {
	const pi = createFakePi();
	extension(pi);
	(pi as any).exec = async (cmd: string, argv: string[], options: { cwd: string }) => {
		execCalls++;
		if (execRejects) throw new Error("exec failed");
		try {
			return { stdout: execFileSync(cmd, argv, { cwd: options.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), stderr: "", code: 0, killed: false };
		} catch (error: any) {
			return { stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? ""), code: typeof error.status === "number" ? error.status : 1, killed: false };
		}
	};
	const ctx = createFakeCtx({ cwd, pi });
	return { pi, ctx, done: pi.commands.get(command)!.handler(args, ctx) };
}

describe("the agents and profile views follow the branch tier (#183)", () => {
	it("/brigadev:agents shows the @T2 route and the tier on a T2 branch", async () => {
		const { ctx, done } = run(subagents, "brigadev:agents");
		await done;
		const text = ctx.notifications.map((n) => n.message).join("\n");
		assert.match(text, /^brigadev-worker .*→ a\/tier2 .*\[profile:p\/brigadev-worker@T2\]/m, text);
		assert.match(text, /branch tier T2/, text);
	});

	it("/brigadev:profile shows the @T2 route and the tier on a T2 branch", async () => {
		const { ctx, done } = run(profiles, "brigadev:profile");
		await done;
		const text = ctx.notifications.map((n) => n.message).join("\n");
		assert.match(text, /^brigadev-worker\s+a\/tier2 · .*\(profile:brigadev-worker@T2\)/m, text);
		assert.match(text, /branch tier T2/, text);
	});

	const bothViews = async (cwd = repo) => {
		const out: string[] = [];
		for (const [extension, command] of [[subagents, "brigadev:agents"], [profiles, "brigadev:profile"]] as const) {
			const { ctx, done } = run(extension, command, "", cwd);
			await done;
			out.push(`${command}\n${ctx.notifications.map((n) => n.message).join("\n")}`);
		}
		return out;
	};

	it("a profile without @T keys reads no git and adds no tier line", async () => {
		writeJson("brigadev-profiles.json", { version: 1, active: "p", profiles: { p: { "brigadev-worker": "a/plain" } } });
		execCalls = 0;
		try {
			for (const text of await bothViews()) {
				assert.match(text, /^brigadev-worker .*a\/plain/m, text);
				assert.doesNotMatch(text, /branch tier/, text);
			}
			assert.equal(execCalls, 0);
		} finally {
			writeJson("brigadev-profiles.json", { version: 1, active: "p", profiles: { p: { "brigadev-worker": "a/plain", "brigadev-worker@T2": "a/tier2" } } });
		}
	});

	it("a git read that throws leaves both views on the plain route with the tier unknown", async () => {
		execRejects = true;
		try {
			for (const text of await bothViews()) {
				assert.match(text, /^brigadev-worker .*a\/plain/m, text);
				assert.match(text, /branch tier unknown/, text);
			}
		} finally {
			execRejects = false;
		}
	});

	it("without rigor careful this branch is below T2, so @T2 does not apply and the views name its tier", async () => {
		writeJson("brigadev.json", {});
		try {
			for (const text of await bothViews()) {
				assert.match(text, /^brigadev-worker .*a\/plain/m, text);
				assert.match(text, /branch tier T[01]: @T[01] keys apply/, text);
			}
		} finally {
			writeJson("brigadev.json", { rigor: "careful" });
		}
	});

	it("outside git both views use the plain key and say the tier is unknown", async () => {
		const outside = path.join(root, "no-git");
		fs.mkdirSync(outside, { recursive: true });
		for (const [extension, command] of [[subagents, "brigadev:agents"], [profiles, "brigadev:profile"]] as const) {
			const { ctx, done } = run(extension, command, "", outside);
			await done;
			const text = ctx.notifications.map((n) => n.message).join("\n");
			assert.match(text, /^brigadev-worker .*a\/plain/m, `${command}\n${text}`);
			assert.match(text, /branch tier unknown/, `${command}\n${text}`);
		}
	});
});
