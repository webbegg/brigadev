// Guides selected by data (infinitary-borrowings S8): the lazy guides in assets/ declare which menu workflows they
// serve in their frontmatter (`when: { workflows: [<workflow id>...] }`, a workflow id being its file name without
// `.md`), and a request composed from the workflow menu names those guides. The guides stay lazy files the parent reads;
// nothing is added to the system prompt. Pure apart from reading the guide files.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Workflow, workflowId } from "./workflows.ts";

/** The lazy guides, in the order a request names them. `codemode.md` is not one: it is injected into the system prompt. */
export const GUIDE_FILES: readonly string[] = ["diagnosis.md", "grill.md", "odd-tracking.md", "delegation.md"];

/** The `when.workflows` list of a guide's frontmatter; undefined without frontmatter or without the list. */
export function guideWorkflows(content: string): string[] | undefined {
	const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content)?.[1];
	if (!frontmatter || !/^when:\s*$/m.test(frontmatter)) return undefined;
	const list = /^\s+workflows:\s*\[([^\]]*)\]\s*$/m.exec(frontmatter)?.[1];
	if (list === undefined) return undefined;
	return list
		.split(",")
		.map((id) => id.trim())
		.filter(Boolean);
}

/** The full paths of the guides under `assetsRoot` whose `when.workflows` includes `workflowId`, in guide order. */
export function guidesFor(workflowId: string, assetsRoot: string): string[] {
	return GUIDE_FILES.map((name) => join(assetsRoot, name)).filter((path) => {
		if (!existsSync(path)) return false;
		return guideWorkflows(readFileSync(path, "utf8"))?.includes(workflowId) ?? false;
	});
}

/** The guides a workflow started from the menu names: matched by its id (file name without `.md`). */
export function menuGuides(workflow: Workflow, assetsRoot: string): string[] {
	return guidesFor(workflowId(workflow), assetsRoot);
}

/** The line a composed request ends with. */
export function guidesLine(paths: readonly string[]): string {
	return `Guides for this workflow (read each when its step comes): ${paths.map((path) => `\`${path}\``).join(", ")}`;
}
