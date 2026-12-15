// Guides selected by data (infinitary-borrowings S8): the lazy guides in assets/ declare which menu workflows they
// serve in their frontmatter (`when: { workflows: [<workflow id>...] }`, a workflow id being its file name without
// `.md`), and a request composed from the workflow menu names those guides. The guides stay lazy files the parent reads;
// nothing is added to the system prompt. Pure apart from reading the guide files; the frontmatter is read with the
// parser passed in (Pi's `parseFrontmatter`), so any YAML form of the list works (#185).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FrontmatterParser } from "./agents.ts";
import { type Workflow, workflowId } from "./workflows.ts";

/** The lazy guides, in the order a request names them. `codemode.md` is not one: it is injected into the system prompt. */
export const GUIDE_FILES: readonly string[] = ["diagnosis.md", "grill.md", "odd-tracking.md", "delegation.md"];

/**
 * The `when.workflows` list of a guide's frontmatter; undefined without frontmatter, without the list, when the list is
 * not one of strings, or when the frontmatter does not parse.
 */
export function guideWorkflows(content: string, parse: FrontmatterParser): string[] | undefined {
	let frontmatter: Record<string, unknown>;
	try {
		frontmatter = parse(content).frontmatter;
	} catch {
		return undefined;
	}
	const when = frontmatter?.when;
	const list = when && typeof when === "object" ? (when as Record<string, unknown>).workflows : undefined;
	if (!Array.isArray(list) || !list.every((id) => typeof id === "string")) return undefined;
	return list.map((id) => id.trim()).filter(Boolean);
}

/** The full paths of the guides under `assetsRoot` whose `when.workflows` includes `workflowId`, in guide order. */
export function guidesFor(workflowId: string, assetsRoot: string, parse: FrontmatterParser): string[] {
	return GUIDE_FILES.map((name) => join(assetsRoot, name)).filter((path) => {
		if (!existsSync(path)) return false;
		return guideWorkflows(readFileSync(path, "utf8"), parse)?.includes(workflowId) ?? false;
	});
}

/** The guides a workflow started from the menu names: matched by its id (file name without `.md`). */
export function menuGuides(workflow: Workflow, assetsRoot: string, parse: FrontmatterParser): string[] {
	return guidesFor(workflowId(workflow), assetsRoot, parse);
}

/** The line a composed request ends with. */
export function guidesLine(paths: readonly string[]): string {
	return `Guides for this workflow (read each when its step comes): ${paths.map((path) => `\`${path}\``).join(", ")}`;
}
