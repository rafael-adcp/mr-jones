import { renderCard } from "./card.js";
import { isCarded } from "./dedup.js";
import { assessRisk } from "./risk.js";
import { matchingRule } from "./rules.js";
import { sanitizeCandidate } from "./sanitize.js";

function noteFlags({ risk_notes }) {
  return risk_notes.map((note) => ({ name: "triage_note", detail: `— ${note}` }));
}

/** Takes one sanitized candidate through triage -> risk -> card. */
export class Pipeline {
  #inbox;
  #rules;
  #triage;

  constructor({ inbox, rules, triage }) {
    this.#inbox = inbox;
    this.#rules = rules;
    this.#triage = triage;
  }

  async process(fetched) {
    const candidate = sanitizeCandidate(fetched);
    const rule = matchingRule(candidate, this.#rules);
    if (!rule) return { outcome: "ignored" };
    if (await isCarded(this.#inbox, candidate.source_key)) return { outcome: "duplicate" };
    return this.#createCard({ ...candidate, project: rule.project });
  }

  async #createCard(candidate) {
    const draft = await this.#triage.draft(candidate);
    const flags = [...assessRisk(candidate), ...noteFlags(draft)];
    await this.#inbox.createIssue(renderCard(candidate, draft, flags));
    return { outcome: "created", triage_error: draft.error };
  }
}
