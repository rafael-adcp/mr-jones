import Ajv2020 from "ajv/dist/2020.js";

import schema from "../schema/triage.schema.json" with { type: "json" };
import { UNWRITTEN } from "./card.js";
import { sanitizeText } from "./sanitize.js";
import { triagePrompt } from "./triage-prompt.js";

const ajv = new Ajv2020({ allErrors: true, strict: false });
const matchesSchema = ajv.compile(schema);

function parse(output) {
  // Models often wrap JSON in a Markdown fence even when told not to.
  const json = output.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1");
  try {
    return JSON.parse(json);
  } catch {
    // The original error quotes the output, which must not reach the logs.
    throw new Error("Triage answer was not valid JSON");
  }
}

function assertSchema(answer) {
  if (!matchesSchema(answer)) throw new Error(`Triage answer broke its schema: ${ajv.errorsText(matchesSchema.errors)}`);
}

function assertUsable({ summary, goal, acceptance }) {
  if (![summary, goal, ...acceptance].every(Boolean)) throw new Error("Triage answer had no usable text");
}

// The model may echo hidden content from its input.
function sanitized({ summary, goal, acceptance, risk_notes }) {
  return {
    summary: sanitizeText(summary),
    goal: sanitizeText(goal),
    acceptance: acceptance.map(sanitizeText),
    risk_notes: risk_notes.map(sanitizeText),
  };
}

function allowedLevel(levels, suggestion) {
  return [suggestion, "medium", levels[0]].find((level) => levels.includes(level));
}

/** Turns a candidate into a draft the owner can review. */
export class Triage {
  #cli;
  #config;

  constructor(cli, config) {
    this.#cli = cli;
    this.#config = config;
  }

  /** Never fails: without a usable answer, the owner writes the draft. */
  async draft(candidate) {
    try {
      return this.#triaged(candidate, parse(await this.#cli.ask(triagePrompt(candidate, this.#config))));
    } catch (error) {
      return this.#untriaged(candidate, error.message);
    }
  }

  #triaged(candidate, answer) {
    assertSchema(answer);
    const text = sanitized(answer);
    assertUsable(text);
    const allowed = { project: candidate.project, actor: null, ...this.#levels(answer) };
    const dropped = Object.keys(allowed).filter((field) => answer[field] && answer[field] !== allowed[field]);
    if (dropped.length) text.risk_notes.push(`Dropped model values that are not allowed: ${dropped.join(", ")}.`);
    return { ...text, ...allowed, kind: answer.kind, labels: [] };
  }

  #untriaged({ title, kind_hint }, error) {
    return {
      summary: title,
      goal: UNWRITTEN,
      acceptance: [UNWRITTEN],
      risk_notes: [],
      project: null,
      actor: null,
      ...this.#levels({}),
      kind: kind_hint ?? "investigation",
      labels: ["untriaged"],
      error,
    };
  }

  #levels({ tier, effort }) {
    const { tiers, efforts } = this.#config;
    return { tier: allowedLevel(tiers, tier), effort: allowedLevel(efforts, effort) };
  }
}
