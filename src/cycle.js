import { log } from "./log.js";

const COUNTERS = { created: "cards_created", duplicate: "duplicates", ignored: "ignored", failed: "errors" };

class SourceReport {
  outcome = "success";
  cards_created = 0;
  duplicates = 0;
  ignored = 0;
  errors = 0;

  count(outcome) {
    this[COUNTERS[outcome]] += 1;
  }

  fail() {
    this.outcome = "failed";
    this.count("failed");
  }
}

function lookback({ lookbackMinutes }) {
  const to = new Date();
  return { from: new Date(to - lookbackMinutes * 60_000), to };
}

/** Polls every source once. A failure is reported and never stops the rest. */
export class Cycle {
  #sources;
  #pipeline;

  constructor(sources, pipeline) {
    this.#sources = sources;
    this.#pipeline = pipeline;
  }

  async run() {
    const started_at = new Date().toISOString();
    const sources = {};
    for (const source of this.#sources) sources[source.name] = await this.#poll(source);
    const cards_created = Object.values(sources).reduce((total, report) => total + report.cards_created, 0);
    return { started_at, cards_created, sources };
  }

  async #poll(source) {
    const report = new SourceReport();
    try {
      for (const candidate of await source.poll(lookback(source))) {
        report.count(await this.#process(source, candidate));
      }
    } catch (error) {
      report.fail();
      log({ step: "poll", source: source.name, outcome: "failed", error: error.message });
    }
    return report;
  }

  async #process(source, candidate) {
    const result = await source.fetch(candidate)
      .then((fetched) => this.#pipeline.process(fetched))
      .catch((error) => ({ outcome: "failed", error: error.message }));
    log({ step: "candidate", source_key: candidate.source_key, ...result });
    return result.outcome;
  }
}
