// The decision contract of `ask_user_choice` (infinitary-borrowings S2): the agent's answer leads in one line, optional
// evidence follows, 2-5 options, and exactly one recommended. Pure, so the tool and its tests share one definition.

export const LEAD_MAX = 160;
export const EVIDENCE_MAX = 400;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 5;

export interface DecisionInput {
	lead?: unknown;
	evidence?: unknown;
	options?: readonly unknown[];
	recommended?: unknown;
}

/** Every rule the call breaks, in a fixed order (lead, evidence, options, recommended); empty when it follows the contract. */
export function decisionProblems(input: DecisionInput): string[] {
	const problems: string[] = [];
	const lead = typeof input.lead === "string" ? input.lead.trim() : "";
	if (!lead) problems.push(`lead: give your answer in one line first (1-${LEAD_MAX} characters)`);
	else if (/[\r\n]/.test(lead)) problems.push("lead: one line, no line breaks");
	else if (lead.length > LEAD_MAX) problems.push(`lead: at most ${LEAD_MAX} characters, got ${lead.length}`);
	if (typeof input.evidence === "string" && input.evidence.length > EVIDENCE_MAX) problems.push(`evidence: at most ${EVIDENCE_MAX} characters, got ${input.evidence.length}`);
	const count = input.options?.length ?? 0;
	if (count < MIN_OPTIONS || count > MAX_OPTIONS) problems.push(`options: give ${MIN_OPTIONS}-${MAX_OPTIONS} options, got ${count}`);
	if (typeof input.recommended !== "number") problems.push("recommended: mark one option with its 1-based number");
	else if (count >= MIN_OPTIONS && (!Number.isInteger(input.recommended) || input.recommended < 1 || input.recommended > count))
		problems.push(`recommended: must be between 1 and ${count}, got ${input.recommended}`);
	return problems;
}
