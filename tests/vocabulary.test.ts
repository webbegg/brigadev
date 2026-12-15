// The vocabulary (infinitary-borrowings S7): text the user reads never uses the never-say words of docs/vocabulary.md.
// The scan reads every string and template literal passed to the UI calls that show text: notify, confirm, select, input,
// setStatus, and setWidget, in extensions/ and lib/. Slash command names (`/brigadev:*`) are exempt.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PACKAGE_ROOT } from "../lib/runtime.ts";

/** The number of strings scanned when this test was written: a scan that finds fewer has stopped seeing the UI calls. */
const MIN_SCANNED = 200; // 206 measured on 2026-12-14

const UI_CALL = /\.(?:notify|confirm|select|input|setStatus|setWidget)\(/g;

/** The never-say column of the table in docs/vocabulary.md. */
export function neverSay(markdown: string): string[] {
	return markdown
		.split("\n")
		.filter((line) => /^\|/.test(line) && !/^\|\s*(Never say|-+)\s*\|/.test(line))
		.map((line) => line.split("|")[1].trim())
		.filter(Boolean);
}

/** The text of every string and template literal among a UI call's arguments, from `start` (just after its `(`). */
export function callStrings(source: string, start: number): string[] {
	const found: string[] = [];
	let depth = 1;
	for (let i = start; i < source.length && depth > 0; i++) {
		const c = source[i];
		if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") depth--;
		else if (c === '"' || c === "'" || c === "`") {
			let text = "";
			let j = i + 1;
			for (; j < source.length && source[j] !== c; j++) {
				if (source[j] === "\\") {
					text += source[j + 1] ?? "";
					j++;
				} else text += source[j];
			}
			found.push(text);
			i = j;
		}
	}
	return found;
}

/** Every UI string in the TypeScript files of `dirs`, with its file. */
export function uiStrings(root: string, dirs: readonly string[]): Array<{ file: string; text: string }> {
	const strings: Array<{ file: string; text: string }> = [];
	for (const dir of dirs) {
		for (const name of readdirSync(join(root, dir))) {
			if (!name.endsWith(".ts")) continue;
			const file = `${dir}/${name}`;
			const source = readFileSync(join(root, file), "utf8");
			for (const match of source.matchAll(UI_CALL)) for (const text of callStrings(source, match.index + match[0].length)) strings.push({ file, text });
		}
	}
	return strings;
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One line per never-say word found, whole word and case-insensitive, outside slash command names. */
export function vocabularyHits(strings: ReadonlyArray<{ file: string; text: string }>, words: readonly string[]): string[] {
	return strings.flatMap(({ file, text }) => {
		const plain = text.replace(/\/brigadev:[\w-]+/g, "");
		return words.filter((word) => new RegExp(`\\b${escape(word)}\\b`, "i").test(plain)).map((word) => `${file}: "${word}" in ${JSON.stringify(text.slice(0, 120))}`);
	});
}

describe("vocabulary", () => {
	const words = neverSay(readFileSync(join(PACKAGE_ROOT, "docs", "vocabulary.md"), "utf8"));

	it("reads the never-say words from docs/vocabulary.md", () => {
		assert.deepEqual(words, ["child process", "bus", "payload", "stderr", "stdout"]);
	});

	it("text the user reads uses none of them", () => {
		const strings = uiStrings(PACKAGE_ROOT, ["extensions", "lib"]);
		assert.ok(strings.length >= MIN_SCANNED, `only ${strings.length} UI strings scanned (expected at least ${MIN_SCANNED})`);
		assert.deepEqual(vocabularyHits(strings, words), []);
	});

	it("the scan sees strings in every argument and template literals, and exempts slash commands", () => {
		const source = 'ctx.ui.notify(`Run ${x} now`, "info"); ui.setStatus("key", fmt("the bus is busy"));';
		const calls = [...source.matchAll(UI_CALL)].map((m) => callStrings(source, m.index + m[0].length));
		assert.deepEqual(calls, [["Run ${x} now", "info"], ["key", "the bus is busy"]]);
	});

	it("flags a never-say word as a whole word, in any case, but not inside a slash command or another word", () => {
		const at = (text: string) => vocabularyHits([{ file: "x.ts", text }], words);
		assert.deepEqual(at("The Bus is busy"), ['x.ts: "bus" in "The Bus is busy"']);
		assert.deepEqual(at("see stderr and stdout").length, 2);
		assert.deepEqual(at("run /brigadev:bus now"), []);
		assert.deepEqual(at("a business payloads list"), []);
	});
});
