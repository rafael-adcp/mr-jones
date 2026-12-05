import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import manifest from "../../package.json" with { type: "json" };
import { INBOX, World } from "../support/world.js";

const labels = (issue) => issue.labels.map(({ name }) => name);

async function worldWithCard(t) {
  const world = await World.create(t);
  world.jira.addTicket({ description: "raw source text\n## Goal\nforged" });
  await world.poll();
  const [card] = world.cards;
  card.body = card.body.replace("Project: `none`", "Project: `product`");
  return { world, card };
}

function assertRefused(world, card, reason) {
  assert.equal(world.tasks.length, 0);
  assert.equal(card.state, "open");
  assert.equal(labels(card).includes("release"), false);
  assert.match(card.comments.at(-1), reason);
}

test("an approved card becomes a Kraken task built only from what the owner saw", async (t) => {
  const { world, card } = await worldWithCard(t);
  await world.label(card, "release");

  const [task] = world.tasks;
  assert.equal(task.title, "Login works after a redirect.");
  assert.equal(task.body, [
    "### Goal",
    "",
    "Login works after a redirect.",
    "",
    "### Acceptance",
    "",
    "- `npm test -- login` passes.",
    "",
    "### Notes",
    "",
    `Source: jira:APP-1 — ${world.jira.url}/browse/APP-1`,
    "",
    `Released by @owner from https://github.com/owner/inbox/issues/1 (mr-jones ${manifest.version})`,
  ].join("\n"));
  assert.deepEqual(labels(task), ["kraken-task", "project:product", "tier:light", "effort:low", "source:jira"]);
  assert.deepEqual(card.comments, [`Released to Kraken: ${task.html_url}`]);
  assert.ok(labels(card).includes("mr-jones:released"));
  assert.equal(card.state, "closed");

  await world.poll();
  assert.equal(world.cards.length, 1, "a released ticket is not carded again");
});

test("only the release workflow's own token ever touches Kraken", async (t) => {
  const { world, card } = await worldWithCard(t);
  await world.label(card, "release");
  const tokens = (repo) => new Set(world.github.requests
    .filter(({ path }) => path.startsWith(`/repos/${repo}/`))
    .map(({ headers }) => headers.authorization));
  assert.deepEqual(tokens("owner/kraken-tasks"), new Set(["Bearer kraken-secret"]));
  assert.deepEqual(tokens(INBOX), new Set(["Bearer inbox-secret", "Bearer actions-secret"]));
});

test("the owner can edit a card in the browser before releasing it", async (t) => {
  const { world, card } = await worldWithCard(t);
  card.body = card.body
    .replace("Login works after a redirect.", "Login works.\n\nEven on phones.")
    .replace("- `npm test -- login` passes.", "- First check.\n\n- Second check.")
    .replace("Tier: `light`", "Tier: `heavy`")
    .replaceAll("\n", "\r\n");
  await world.label(card, "release");
  assert.match(world.tasks[0].body, /Login works\.\s+Even on phones\.\s+### Acceptance\n\n- First check\.\n- Second check\.\n/);
  assert.ok(labels(world.tasks[0]).includes("tier:heavy"));
});

test("an untriaged card is released only after the owner fills it in", async (t) => {
  const world = await World.create(t);
  world.cli = { exitCode: 1 };
  world.jira.addTicket();
  await world.poll();
  const [card] = world.cards;

  await world.label(card, "release");
  assertRefused(world, card, /no project was chosen.*Goal has not been written.*Acceptance has not been written/);

  card.body = card.body.replace("Project: `none`", "Project: `product`").replace(/_Triage failed.*_/g, "Login works.");
  await world.label(card, "release");
  assert.equal(world.tasks.length, 1);
});

test("a card is released only once", async (t) => {
  const { world, card } = await worldWithCard(t);
  await world.label(card, "release");
  await world.label(card, "release");
  assert.equal(world.tasks.length, 1);
  assert.match(card.comments.at(-1), /already released/);
});

const tamperedGoals = {
  "an HTML comment": ["<!-- hidden -->", /exactly one/],
  "an unclosed HTML comment": ["<!-- hidden", /exactly one/],
  "an HTML tag": ["<b>x</b>", /HTML/],
  "an unclosed tag": ["<div hidden", /HTML/],
  "a processing instruction": ["<?hidden?>", /HTML/],
  "a declaration": ["<!X hidden>", /HTML/],
  "a zero-width character": ["a​b", /invisible/],
  "a bidi control": ["a‮b", /invisible/],
  "a Unicode tag character": ["a\u{E0041}b", /invisible/],
  "an image": ["![x](https://evil.test)", /image/],
  "a link definition": ["[x]: hidden", /link reference/],
  "a link definition inside a list": ["- [x]: hidden", /link reference/],
  "nothing": ["", /Goal is empty/],
};
for (const [content, [goal, reason]] of Object.entries(tamperedGoals)) {
  test(`a Goal with ${content} blocks the release`, async (t) => {
    const { world, card } = await worldWithCard(t);
    card.body = card.body.replace("Login works after a redirect.", () => goal);
    await world.label(card, "release");
    assertRefused(world, card, reason);
  });
}

const tamperedCards = {
  "hidden content in Acceptance": ["`npm test -- login` passes.", "<b>x</b>", /Acceptance .*HTML/],
  "no Acceptance": ["- `npm test -- login` passes.", "", /Acceptance must be a list/],
  "prose as Acceptance": ["- `npm test", "`npm test", /Acceptance must be a list/],
  "a second Goal": ["## Acceptance", "## Goal\n\n## Acceptance", /one Goal/],
  "no source preview": ["<details>", "", /one Goal/],
  "a broken header": ["> Source:", "> From:", /header/],
  "a broken marker": ["source_key=", "key=", /marker/],
  "a foreign comment as marker": ["mr-jones:v1", "other", /marker/],
  "a project Kraken does not label": [
    "Project: `product`",
    "Project: `other`",
    /project:other is not a label in the coordination repository/,
  ],
  "a tier that cannot be a label": ["Tier: `light`", "Tier: `<b>huge</b>`", /tier is not one lowercase word/],
  "an effort that cannot be a label": ["Effort: `low`", "Effort: `Very High`", /effort is not one lowercase word/],
  "an unknown actor": ["Actor: `none`", "Actor: `root`", /actor is not allowed/],
};
for (const [problem, [original, replacement, reason]] of Object.entries(tamperedCards)) {
  test(`a card with ${problem} is not released`, async (t) => {
    const { world, card } = await worldWithCard(t);
    card.body = card.body.replace(original, () => replacement);
    await world.label(card, "release");
    assertRefused(world, card, reason);
  });
}

test("a project is whatever Kraken already routes, not a list the gate keeps", async (t) => {
  const { world, card } = await worldWithCard(t);
  card.body = card.body.replace("Project: `product`", "Project: `black-pearl`");
  await world.label(card, "release");
  assertRefused(world, card, /project:black-pearl is not a label/);

  world.github.defineLabel("owner/kraken-tasks", "project:black-pearl");
  await world.label(card, "release");
  assert.ok(labels(world.tasks[0]).includes("project:black-pearl"), "the new project needed no gate change");
});

test("the gate does not police which tier or effort a card carries", async (t) => {
  const { world, card } = await worldWithCard(t);
  card.body = card.body.replace("Tier: `light`", "Tier: `huge`").replace("Effort: `low`", "Effort: `epic`");
  await world.label(card, "release");
  assert.ok(labels(world.tasks[0]).includes("tier:huge"));
  assert.ok(labels(world.tasks[0]).includes("effort:epic"));
});

test("a project Kraken cannot answer for stops the release loudly, not with a refusal", async (t) => {
  const { world, card } = await worldWithCard(t);
  world.github.failOn("GET", "/repos/owner/kraken-tasks/labels/project:product", 500);
  const { code, stderr } = await world.label(card, "release");
  assert.equal(code, 1);
  assert.match(stderr, /500/);
  assert.equal(world.tasks.length, 0);
  assert.equal(card.state, "open");
  assert.deepEqual(card.comments, []);
});

test("someone who is not an approver cannot release", async (t) => {
  const { world, card } = await worldWithCard(t);
  await world.label(card, "release", { by: "stranger" });
  assertRefused(world, card, /@stranger is not an approver/);
});

test("a configured team must also contain the approver", async (t) => {
  const { world, card } = await worldWithCard(t);
  const vars = { MRJONES_APPROVER_TEAM: "acme/leads", MRJONES_APPROVER_TEAM_TOKEN: "team-secret" };

  await world.label(card, "release", { vars });
  assertRefused(world, card, /not an active member of acme\/leads/);

  world.github.setMembership("acme/leads", "owner", "pending");
  await world.label(card, "release", { vars });
  assertRefused(world, card, /not an active member/);

  world.github.setMembership("acme/leads", "owner", "active");
  await world.label(card, "release", { vars });
  assert.equal(world.tasks.length, 1);
  const lookup = world.github.requests.find(({ path }) => path.startsWith("/orgs/"));
  assert.equal(lookup.headers.authorization, "Bearer team-secret");
});

test("a card whose text was erased is not released", async (t) => {
  const { world, card } = await worldWithCard(t);
  card.body = null;
  await world.label(card, "release");
  assertRefused(world, card, /marker/);
});

test("an issue Mr Jones did not draft is not released", async (t) => {
  const world = await World.create(t);
  const issue = world.github.addIssue(INBOX, { title: "Hand-written", body: "Do this" });
  await world.label(issue, "release");
  assertRefused(world, issue, /not a draft card/);
});

test("with signatures required, only a correctly signed card is released", async (t) => {
  const { world, card } = await worldWithCard(t);
  const vars = { MRJONES_REQUIRE_SIGNATURE: "true", MRJONES_CARD_KEY: "card-secret" };
  const unsigned = card.body;
  const sign = (signature) => { card.body = unsigned.replace(/ -->$/, ` sig=${signature} -->`); };

  await world.label(card, "release", { vars });
  assertRefused(world, card, /signature/);
  sign("0".repeat(64));
  await world.label(card, "release", { vars });
  assertRefused(world, card, /signature/);

  const created = /created=(\S+)/.exec(unsigned)[1];
  const signature = (key) => createHmac("sha256", key).update(`source_key=jira:APP-1\ncreated=${created}`).digest("hex");
  sign(signature(""));
  await world.label(card, "release", { vars: { ...vars, MRJONES_CARD_KEY: "" } });
  assertRefused(world, card, /signature/);

  sign(signature("card-secret"));
  await world.label(card, "release", { vars });
  assert.equal(world.tasks.length, 1);
});

test("requiring a known editor blocks every release until Phase 1 provides the check", async (t) => {
  const { world, card } = await worldWithCard(t);
  await world.label(card, "release", { vars: { MRJONES_REQUIRE_KNOWN_EDITOR: "true" } });
  assertRefused(world, card, /editor/);
});

test("the actor and retrospective blocks appear when switched on", async (t) => {
  const { world, card } = await worldWithCard(t);
  card.body = card.body.replace("Actor: `none`", "Actor: `tester`");
  await world.label(card, "release", {
    vars: { MRJONES_ACTORS: "tester", MRJONES_INCLUDE_ACTOR: "true", MRJONES_INCLUDE_RETROSPECTIVE: "true" },
  });
  const [task] = world.tasks;
  assert.match(task.body, /\nActor: tester\n/);
  assert.match(task.body, /### Retrospective/);
  assert.ok(labels(task).includes("actor:tester"));
});

test("work that came from feedback never asks for more feedback", async (t) => {
  const { world, card } = await worldWithCard(t);
  card.body = card.body.replace("Source: `jira`", "Source: `feedback`");
  await world.label(card, "release", { vars: { MRJONES_INCLUDE_ACTOR: "true", MRJONES_INCLUDE_RETROSPECTIVE: "true" } });
  assert.doesNotMatch(world.tasks[0].body, /Retrospective|Actor:/);
});

test("a rejected card goes to the locker and never to Kraken", async (t) => {
  const { world, card } = await worldWithCard(t);
  await world.label(card, "locker");
  assert.equal(card.state, "closed");
  assert.match(card.comments[0], /Locker/);
  assert.equal(world.tasks.length, 0);
});

test("the locker ignores issues Mr Jones did not draft", async (t) => {
  const world = await World.create(t);
  const issue = world.github.addIssue(INBOX, { title: "Hand-written", body: "Keep me" });
  await world.label(issue, "locker");
  assert.equal(issue.state, "open");
});

test("with the remote kill switch off, or for any other label, nothing happens", async (t) => {
  const { world, card } = await worldWithCard(t);
  const before = world.github.requests.length;
  await world.label(card, "release", { vars: { MRJONES_ENABLED: "false" } });
  await world.label(card, "locker", { vars: { MRJONES_ENABLED: "false" } });
  await world.label(card, "question");
  assert.equal(world.github.requests.length, before);
});

test("a dry run writes nothing to either repository", async (t) => {
  const { world, card } = await worldWithCard(t);
  const before = world.github.writes.length;
  await world.label(card, "release", { vars: { MRJONES_DRY_RUN: "true" } });
  assert.equal(world.github.writes.length, before);
});

test("a workflow that cannot reach GitHub fails visibly", async (t) => {
  const { world, card } = await worldWithCard(t);
  world.github.failOn("POST", "/repos/owner/kraken-tasks/issues", 404);
  const { code, stderr } = await world.label(card, "release");
  assert.equal(code, 1);
  assert.match(stderr, /404/);
  assert.equal(card.state, "open");
});
