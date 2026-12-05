import { Refusal } from "./refusal.js";

export const UNWRITTEN = "_Triage failed: write this before release_";

const MARKER = /<!-- mr-jones:v1 ([!-~ ]+) -->/;
// Printable ASCII only where the value reaches the Kraken task unchecked.
const HEADER = new RegExp([
  "^> Source: `(?<source>[a-z]+)`",
  "Original: <(?<url>https?://[!-;=?-~]+)>",
  "Kind: `(?<kind>[a-z]+)`",
  "Project: `(?<project>[^`\\n]+)`",
  "Actor: `(?<actor>[^`\\n]+)`",
  "Tier: `(?<tier>[^`\\n]+)`",
  "Effort: `(?<effort>[^`\\n]+)`",
].join(" · "), "m");

function oneLine(text) {
  return text.replace(/\s+/g, " ").trim();
}

// Keeps model text from adding headings, lists or quotes to the card.
function escapeBlocks(text) {
  return text.replace(/^(?=(?:#+|[>*+-])\s)/gm, "\\");
}

function defuse(text) {
  return text
    .replace(/@/g, "@\u200B")
    .replace(/http(s?):\/\//gi, "hxxp$1://")
    .replace(/!\[/g, "! [");
}

function fenced(text) {
  const longestRun = Math.max(2, ...(text.match(/`+/g) ?? []).map(({ length }) => length));
  const fence = "`".repeat(longestRun + 1);
  return `${fence}text\n${text}\n${fence}`;
}

function header({ source, source_url }, { kind, project, actor, tier, effort }) {
  return `> Source: \`${source}\` · Original: <${source_url}> · Kind: \`${kind}\` · Project: \`${project ?? "none"}\``
    + ` · Actor: \`${actor ?? "none"}\` · Tier: \`${tier}\` · Effort: \`${effort}\``;
}

function flagList(flags) {
  return flags.map(({ name, detail }) => `- \`${name}\` ${oneLine(detail)}`).join("\n") || "No flags";
}

function cardBody(candidate, draft, flags) {
  return `${header(candidate, draft)}

## Risk flags

${flagList(flags)}

## Goal

${escapeBlocks(draft.goal)}

## Acceptance

${draft.acceptance.map((item) => `- ${oneLine(item)}`).join("\n")}

<details>
<summary>Sanitized source (untrusted)</summary>

${fenced(defuse(`${candidate.title}\n\n${candidate.body}`.trim()))}

</details>

<!-- mr-jones:v1 source_key=${candidate.source_key} created=${new Date().toISOString()} -->`;
}

export function renderCard(candidate, draft, flags) {
  return {
    title: oneLine(draft.summary) || candidate.source_key,
    body: cardBody(candidate, draft, flags),
    labels: ["mr-jones:draft", `source:${candidate.source}`, `kind:${draft.kind}`, ...draft.labels],
  };
}

function parseMarker(body) {
  if (body.split("<!--").length !== 2) throw new Refusal("the card must hold exactly one HTML comment, its marker");
  const pairs = MARKER.exec(body)?.[1].split(" ").map((pair) => pair.split("=")) ?? [];
  const marker = Object.fromEntries(pairs);
  if (!marker.source_key) throw new Refusal("the card's marker is malformed");
  return marker;
}

function parseHeader(body) {
  const match = HEADER.exec(body);
  if (!match) throw new Refusal("the card's header line is malformed");
  return match.groups;
}

function parseAcceptance(section) {
  const lines = section.split("\n").filter((line) => line.trim());
  const isList = lines.length > 0 && lines.every((line) => /^- +\S/.test(line));
  if (!isList) throw new Refusal('Acceptance must be a list of lines starting with "- "');
  return lines.map((line) => line.slice(2).trim());
}

function parseSections(body) {
  // Everything after <details> is the untrusted source.
  const [editable] = body.split("\n<details>");
  const [, first, goal, second, acceptance, ...others] = editable.split(/^## (Goal|Acceptance)[ \t]*$/m);
  if (first !== "Goal" || second !== "Acceptance" || others.length) {
    throw new Refusal("the card must have one Goal section followed by one Acceptance section");
  }
  return { goal: goal.trim(), acceptance: parseAcceptance(acceptance) };
}

/** Reads back only what the owner saw and could edit, plus the marker. */
export function parseCard(text) {
  const body = text.replaceAll("\r\n", "\n");
  return { marker: parseMarker(body), ...parseHeader(body), ...parseSections(body) };
}
