import { UNWRITTEN } from "../card.js";
import { isOn, listFrom } from "../environment.js";
import { isSigned } from "../provenance.js";
import { Refusal } from "../refusal.js";
import { HIDDEN_CHARACTERS } from "../sanitize.js";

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

function disallowed(card) {
  const allowlists = {
    project: listFrom("MRJONES_PROJECTS"),
    tier: listFrom("MRJONES_TIERS"),
    effort: listFrom("MRJONES_EFFORTS"),
    actor: ["none", ...listFrom("MRJONES_ACTORS")],
  };
  return Object.keys(allowlists)
    .filter((field) => !allowlists[field].includes(card[field]))
    .map((field) => `${field} is not allowed`);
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

export function assertSafe(card) {
  const problems = [
    ...disallowed(card),
    ...hazards("Goal", card.goal),
    ...hazards("Acceptance", card.acceptance.join("\n")),
    ...unsigned(card),
  ];
  if (problems.length) throw new Refusal(problems.join("; "));
}
