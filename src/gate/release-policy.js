import { UNWRITTEN } from "../card.js";
import { isOn, listFrom } from "../environment.js";
import { isSigned } from "../provenance.js";
import { Refusal } from "../refusal.js";
import { HIDDEN_CHARACTERS } from "../sanitize.js";
import { PROJECT_LABEL } from "./kraken-task.js";

// Tier and effort label a task without routing it: no worker reads them, and a
// bad one costs nothing. Keeping them label-shaped is all the gate owes Kraken,
// so the levels themselves stay where they are chosen, in the local config.
const LEVEL = /^[a-z0-9]([a-z0-9-]{0,18}[a-z0-9])?$/;

// What a worker would read differently from what the approver saw.
const HAZARDS = [
  [/^$/, "is empty"],
  [new RegExp(UNWRITTEN), "has not been written"],
  [/<[A-Za-z/!?]/, 'contains HTML (write a space after "<" if it is plain text)'],
  [/!\s*\[/, "contains an image"],
  // Definitions also hide inside list items and quotes.
  [/^[ \t>*+\-\d.)]*\[(?:\\.|[^\]\\])+\]:\s*\S/m, "contains a link reference definition"],
  ...Object.values(HIDDEN_CHARACTERS).map((pattern) => [pattern, "contains an invisible character"]),
];

function hazards(section, text) {
  return HAZARDS.filter(([pattern]) => text.search(pattern) >= 0).map(([, problem]) => `${section} ${problem}`);
}

/**
 * The project must already exist in Kraken, which owns that list: its labels are
 * what routes a task to a worker. Asking Kraken keeps the gate from inventing a
 * project no worker watches, with nothing to restate on either side.
 */
async function unknownProject({ project }, kraken) {
  if (project === "none") return ["no project was chosen: replace `none` in the card's Project with one Kraken routes"];
  const label = `${PROJECT_LABEL}${project}`;
  return await kraken.definesLabel(label) ? [] : [`${label} is not a label in the coordination repository`];
}

function misshapen({ tier, effort }) {
  return Object.entries({ tier, effort })
    .filter(([, level]) => !LEVEL.test(level))
    .map(([field]) => `${field} is not one lowercase word`);
}

function unknownActor({ actor }) {
  return ["none", ...listFrom("MRJONES_ACTORS")].includes(actor) ? [] : ["actor is not allowed"];
}

function unsigned({ marker }) {
  const trusted = !isOn("MRJONES_REQUIRE_SIGNATURE") || isSigned(marker, process.env.MRJONES_CARD_KEY);
  return trusted ? [] : ["the card's signature is missing or invalid"];
}

export function assertReleasable(issue) {
  if (!issue.hasLabel("mr-jones:draft")) throw new Refusal("this is not a draft card");
  if (issue.hasLabel("mr-jones:released")) throw new Refusal("this card was already released");
  // Phase 1 adds the check. Until then, requiring it must block.
  if (isOn("MRJONES_REQUIRE_KNOWN_EDITOR")) throw new Refusal("the last-editor check is not available yet");
}

export async function assertSafe(card, kraken) {
  const problems = [
    ...await unknownProject(card, kraken),
    ...misshapen(card),
    ...unknownActor(card),
    ...hazards("Goal", card.goal),
    ...hazards("Acceptance", card.acceptance.join("\n")),
    ...unsigned(card),
  ];
  if (problems.length) throw new Refusal(problems.join("; "));
}
