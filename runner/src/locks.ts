// The locked acceptance tests in the doc (#129). The loop keeps its locks in the run's state, which a fresh `start` (a new store) does not
// have; the Log line of a finished acceptance ticket names every file it locked, so `start` reads them back from the doc. A line the runner
// wrote before (truncated after five names) gives no list: the caller locks the files of the ticket's done commit instead.

import { isAcceptance } from "../../lib/plan-gate.ts";
import { parseTicketList, sectionRange } from "../../lib/ticket-list.ts";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** One path as the list writes it: plain, or as a code span when plain text would be misread (a `, `, a backtick, a trailing `more)`). */
function pathText(path: string): string {
	const flat = oneLine(path);
	if (!/, |`|^\(|\)$/.test(flat)) return flat;
	const fence = "`".repeat(Math.max(0, ...[...flat.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
	const pad = flat.startsWith("`") || flat.endsWith("`") ? " " : "";
	return `${fence}${pad}${flat}${pad}${fence}`;
}

/** Every locked path for a Log line, `, `-separated, never truncated. */
export function lockListText(paths: readonly string[]): string {
	return paths.map(pathText).join(", ");
}

/** The paths of a lock list; undefined for a truncated list (`(+N more)`, written before #129) or one that does not read back. */
export function parseLockList(text: string): string[] | undefined {
	if (/ \(\+\d+ more\)$/.test(text)) return undefined;
	const paths: string[] = [];
	let rest = text;
	while (rest !== "") {
		const fence = /^`+/.exec(rest)?.[0];
		let path: string;
		let length: number;
		if (fence) {
			const end = rest.indexOf(fence, fence.length);
			if (end === -1) return undefined;
			const inner = rest.slice(fence.length, end);
			path = inner.startsWith(" ") && inner.endsWith(" ") && inner.trim() !== "" ? inner.slice(1, -1) : inner;
			length = end + fence.length;
		} else {
			const comma = rest.indexOf(", ");
			length = comma === -1 ? rest.length : comma;
			path = rest.slice(0, length);
		}
		if (path === "") return undefined;
		paths.push(path);
		rest = rest.slice(length);
		if (rest.startsWith(", ")) rest = rest.slice(2);
		else if (rest !== "") return undefined;
	}
	return paths;
}

/** `earlier`: with `paths` undefined, what the ticket's other whole done lines locked (the caller adds the commit's files to them). */
export type DocLocks = { ticketId: string; sha: string; paths: string[] | undefined; earlier?: string[] };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What a runner-written done line locked: `[]` for none, undefined for a truncated list. */
function lockedBy(line: string): string[] | undefined {
	// The proof before the list ends with `)`: `reproduced (<cmd> failed as expected)` or `(<cmd> passed)`; <cmd> is the plan's.
	const at = line.indexOf("); locked: ");
	return at === -1 ? [] : parseLockList(line.slice(at + "); locked: ".length).trimEnd());
}

/**
 * For each done acceptance ticket whose note starts with its commit: every file its done Log lines locked (a ticket reopened and done again
 * keeps what it locked before, as a running loop does). `paths` is undefined when no whole line names the current commit (none, or one
 * truncated by an older runner): the caller adds the commit's files. Only a line the runner wrote counts: one that starts
 * `- L<n> (<date>): <ID> done <sha> `. Text a worker can put into the Log (a question, an output tail) comes later on its line (#129 review).
 */
export function acceptanceLocksInDoc(text: string): DocLocks[] {
	const lines = text.split("\n");
	const range = sectionRange(lines, "Log");
	const log = range ? lines.slice(range.start, range.end) : [];
	const locks: DocLocks[] = [];
	for (const ticket of parseTicketList(text).tickets) {
		if (ticket.status !== "done" || !isAcceptance(ticket)) continue;
		const sha = /^[0-9a-f]{7,40}\b/.exec(ticket.note)?.[0];
		if (!sha) continue;
		const done = new RegExp(`^- L\\d+ \\(\\d{4}-\\d{2}-\\d{2}\\): ${escape(ticket.id)} done ([0-9a-f]{7,40}) `);
		const paths = new Set<string>();
		let current = false;
		for (const entry of log) {
			const match = done.exec(entry);
			if (!match) continue;
			const locked = lockedBy(entry);
			for (const path of locked ?? []) paths.add(path);
			if (match[1] === sha) current = locked !== undefined;
		}
		locks.push({ ticketId: ticket.id, sha, paths: current ? [...paths] : undefined, ...(current || paths.size === 0 ? {} : { earlier: [...paths] }) });
	}
	return locks;
}
