import { renderCard } from "./card.js";
import { isCarded } from "./dedup.js";
import { assessRisk } from "./risk.js";
import { sanitizeCandidate } from "./sanitize.js";

function noteFlags({ risk_notes }) {
  return risk_notes.map((note) => ({ name: "triage_note", detail: `— ${note}` }));
}

/**
 * Takes one sanitized candidate through triage -> risk -> card. Each source's
 * own query decides what is carded, and its settings which project it goes to.
 */
export class Pipeline {
  #inbox;
  #triage;

  constructor({ inbox, triage }) {
    this.#inbox = inbox;
    this.#triage = triage;
  }

  async process(fetched) {
    const candidate = sanitizeCandidate(fetched);
    if (await isCarded(this.#inbox, candidate.source_key)) return { outcome: "duplicate" };
    return this.#createCard(candidate);
  }

  async #createCard(candidate) {
    const draft = await this.#triage.draft(candidate);
    const flags = [...assessRisk(candidate), ...noteFlags(draft)];
    await this.#inbox.createIssue(renderCard(candidate, draft, flags));
    return { outcome: "created", triage_error: draft.error };
  }
}
