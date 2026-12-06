import manifest from "../../package.json" with { type: "json" };
import { isOn } from "../environment.js";

/** Kraken's routing identity: a worker only ever sees its own project's tasks. */
export const PROJECT_LABEL = "project:";

function hasActor({ actor }) {
  return isOn("MRJONES_INCLUDE_ACTOR") && actor !== "none";
}

function taskBody(card, approver, cardUrl) {
  return `### Goal

${card.goal}

### Acceptance

${card.acceptance.map((item) => `- ${item}`).join("\n")}

### Notes

Source: ${card.marker.source_key} — ${card.url}
${hasActor(card) ? `Actor: ${card.actor}\n` : ""}
Released by @${approver} from ${cardUrl} (mr-jones ${manifest.version})`;
}

/**
 * Builds a task in the format of Kraken's issue template, from the validated
 * parts of a card. The source text is never among them.
 */
export function krakenTask(card, approver, cardUrl) {
  const { project, tier, effort, source, actor } = card;
  const labels = ["kraken-task", `${PROJECT_LABEL}${project}`, `tier:${tier}`, `effort:${effort}`, `source:${source}`];
  return {
    title: card.goal.replace(/\s+/g, " ").slice(0, 120),
    body: taskBody(card, approver, cardUrl),
    labels: hasActor(card) ? [...labels, `actor:${actor}`] : labels,
  };
}
