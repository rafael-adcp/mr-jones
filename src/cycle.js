import { cardedKeys } from "./dedup.js";
import { log } from "./log.js";

const COUNTERS = { created: "cards_created", duplicate: "duplicates", failed: "errors" };

class SourceReport {
  outcome = "success";
  cards_created = 0;
  duplicates = 0;
  errors = 0;

  count(outcome) {
    this[COUNTERS[outcome]] += 1;
  }

  fail() {
    this.outcome = "failed";
    this.count("failed");
  }
}

/**
 * Every cycle reads the same wide window. Deduplication makes repeats free, so a
 * machine that was off or asleep delays a ticket instead of losing it.
 */
function window({ window_hours }) {
  const to = new Date();
  return { from: new Date(to - window_hours * 3_600_000), to };
}

/** Polls every source once. A failure is reported and never stops the rest. */
export class Cycle {
  #sources;
  #inbox;
  #pipeline;
  #polling;

  constructor({ sources, inbox, pipeline, polling }) {
    this.#sources = sources;
    this.#inbox = inbox;
    this.#pipeline = pipeline;
    this.#polling = polling;
  }

  async run() {
    const started_at = new Date().toISOString();
    const carded = await cardedKeys(this.#inbox).catch((error) => error);
    // Without the inbox's keys, any card could be a duplicate: poll nothing.
    if (carded instanceof Error) {
      log({ step: "inbox", outcome: "failed", error: carded.message });
      return { started_at, outcome: "failed", cards_created: 0, sources: {} };
    }
    const sources = {};
    for (const source of this.#sources) sources[source.name] = await this.#poll(source, carded);
    const cards_created = Object.values(sources).reduce((total, report) => total + report.cards_created, 0);
    return { started_at, outcome: "success", cards_created, sources };
  }

  async #poll(source, carded) {
    const report = new SourceReport();
    try {
      for (const candidate of await source.poll(window(this.#polling))) {
        report.count(await this.#process(source, candidate, carded));
      }
    } catch (error) {
      report.fail();
      log({ step: "poll", source: source.name, outcome: "failed", error: error.message });
    }
    return report;
  }

  // A carded ticket is not fetched again: the wide window returns it every cycle.
  async #process(source, { source_key }, carded) {
    if (carded.has(source_key)) return "duplicate";
    const result = await source.fetch({ source_key })
      .then((fetched) => this.#pipeline.process(fetched))
      .catch((error) => ({ outcome: "failed", error: error.message }));
    if (result.outcome === "created") carded.add(source_key);
    log({ step: "candidate", source_key, ...result });
    return result.outcome;
  }
}
