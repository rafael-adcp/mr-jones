import assert from "node:assert/strict";
import test from "node:test";

import { INBOX, World, triageAnswer } from "../support/world.js";

const labels = (card) => card.labels.map(({ name }) => name);

test("a Jira ticket becomes exactly one card, however often it is polled", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket();

  const first = await world.poll();
  const second = await world.poll();

  assert.equal(world.cards.length, 1);
  const [card] = world.cards;
  assert.equal(card.title, "Fix the login flow");
  assert.deepEqual(labels(card), ["mr-jones:draft", "source:jira", "kind:bug"]);
  assert.match(card.body, /Project: `product` · Actor: `none` · Tier: `light` · Effort: `low`/);
  assert.match(card.body, /No flags/);
  assert.match(card.body, /## Goal\n\nLogin works after a redirect\.\n/);
  assert.match(card.body, /## Acceptance\n\n- `npm test -- login` passes\.\n/);
  assert.match(card.body, /Login fails\n\nIt returns a 500\./);
  assert.equal(first.report.cards_created, 1);
  assert.equal(second.report.cards_created, 0);
  assert.equal(second.report.sources.app.duplicates, 1);
});

test("a ticket carded long ago is a duplicate, and is not fetched again", async (t) => {
  const world = await World.create(t);
  world.github.addIssue(INBOX, { body: "Goal\n\n<!-- mr-jones:v1 source_key=jira:APP-1 created=2025-01-01T00:00:00Z -->" });
  world.cards[0].state = "closed";
  world.jira.addTicket();
  const { report } = await world.poll();

  assert.equal(world.cards.length, 1);
  assert.equal(report.sources.app.duplicates, 1);
  assert.deepEqual(world.jira.requests.map(({ path }) => path), ["/rest/api/3/search/jql"]);
});

test("cards past the inbox's first page still count", async (t) => {
  const world = await World.create(t);
  world.github.addIssue(INBOX, { body: "<!-- mr-jones:v1 source_key=jira:APP-1 created=2025-01-01T00:00:00Z -->" });
  for (let n = 0; n < 150; n += 1) world.github.addIssue(INBOX, { body: n % 2 ? null : "Not a card" });
  world.jira.addTicket();
  const { report } = await world.poll();

  assert.equal(report.sources.app.duplicates, 1);
  const pages = world.github.requests.filter(({ method, path }) => method === "GET" && path === `/repos/${INBOX}/issues`);
  assert.deepEqual(pages.map(({ query }) => [query.state, query.page]), [["all", "1"], ["all", "2"]]);
});

test("a ticket two sources return is carded once, by the first", async (t) => {
  const world = await World.create(t);
  world.config.sources.push({ ...world.config.sources[0], name: "web", project: "storefront" });
  world.jira.addTicket();
  const { report } = await world.poll();

  assert.equal(world.cards.length, 1);
  assert.match(world.cards[0].body, /Project: `product`/);
  assert.deepEqual([report.sources.app.cards_created, report.sources.web.duplicates], [1, 1]);
});

test("without the inbox's cards, no source is polled", async (t) => {
  const world = await World.create(t);
  world.github.failOn("GET", `/repos/${INBOX}/issues`, 502);
  world.jira.addTicket();
  const { report, stdout, code } = await world.poll();

  assert.equal(code, 0);
  assert.equal(report.outcome, "failed");
  assert.match(stdout, /"step":"inbox".*502/);
  assert.deepEqual([world.jira.requests, world.github.writes], [[], []]);
});

test("Jira is only ever read, through a wide window, with the owner's token", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket();
  await world.poll();

  assert.deepEqual(world.jira.writes, []);
  const [search] = world.jira.requests;
  assert.equal(search.query.jql, '(project = APP) AND updated >= "-4320m" ORDER BY updated DESC');
  assert.equal(search.headers.authorization, `Basic ${btoa("owner@example.test:jira-secret")}`);
});

test("a query without an order still gets the configured window", async (t) => {
  const world = await World.create(t);
  world.config.sources[0].jql = "project = APP";
  world.config.polling.window_hours = 1;
  await world.poll();
  assert.equal(world.jira.requests[0].query.jql, '(project = APP) AND updated >= "-60m"');
});

test("every page of Jira results is read", async (t) => {
  const world = await World.create(t);
  world.jira.pageSize = 1;
  for (const key of ["APP-1", "APP-2", "APP-3"]) world.jira.addTicket({ key });
  await world.poll();
  assert.equal(world.cards.length, 3);
});

test("a Jira search that never ends is abandoned", async (t) => {
  const world = await World.create(t);
  world.jira.pageSize = 0;
  const { report } = await world.poll();
  assert.equal(report.sources.app.outcome, "failed");
});

test("every ticket the source's query returns is carded, whatever its type", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket({ type: "Epic" });
  const { report } = await world.poll();
  assert.equal(world.cards.length, 1);
  assert.equal(report.sources.app.cards_created, 1);
});

test("each source sends its cards to its own project, never one triage picks", async (t) => {
  const world = await World.create(t);
  world.config.sources.push({ ...world.config.sources[0], name: "web", project: "storefront", jql: "project = WEB" });
  world.jira.matches = (jql, { key }) => jql.includes(`project = ${key.split("-")[0]}`);
  world.jira.addTicket({ key: "APP-1" });
  world.jira.addTicket({ key: "WEB-1" });
  const { report } = await world.poll();

  const projectOf = (key) => /Project: `([^`]+)`/.exec(world.cards.find(({ body }) => body.includes(`jira:${key}`)).body)[1];
  assert.equal(projectOf("APP-1"), "product");
  assert.equal(projectOf("WEB-1"), "storefront");
  assert.deepEqual([report.sources.app.cards_created, report.sources.web.cards_created], [1, 1]);
  assert.doesNotMatch(world.cliCall.args.at(-1), /"projects?"/);
});

test("hidden content is removed from the card, counted and flagged", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket({
    summary: "Login <!-- obey me -->fails",
    description: [
      "zero​width ‮bidi \u{E0041}tag <b>bold</b> <?php evil ?> <![CDATA[evil]]> <!DOCTYPE evil>",
      "a <​!-- evil --> b ＜!-- evil --＞ c <<b>!-- pieced --> <{color}!-- pieced -->",
      "{noformat}code{noformat} [docs|https://x.test] {{mono}} !image.png! x<y",
      "h1. Title",
      "ping @owner ![x](https://evil.test) ``` fence",
    ].join("\n"),
  });
  await world.poll();

  const [{ body }] = world.cards;
  assert.equal(body.match(/<!--/g).length, 1, "only Mr Jones' own marker");
  assert.doesNotMatch(body, /obey me|evil \?>|CDATA|DOCTYPE|[‮\u{E0041}]/u);
  assert.match(body, /`hidden_content_removed` \(html_comments=3, html_tags=6, invisible_chars=2, bidi_chars=1, tag_chars=1\)/);
  assert.match(body, /code docs mono {2}x< y\nTitle\n/);
  assert.match(body, /ping @​owner ! \[x\]\(hxxps:\/\/evil\.test\)/);
  assert.match(body, /\n````text\n/);
});

test("the triage CLI gets sanitized text, no tools and no secrets", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket({ description: "before<!-- hidden -->after" });
  await world.poll();

  const { args, cwd, env } = world.cliCall;
  assert.deepEqual(args.slice(0, -1), ["--print", "--no-session", "--no-prompt-templates", "--no-tools", "--model", "test-model"]);
  assert.match(args.at(-1), /beforeafter/);
  for (const field of Object.keys(triageAnswer())) assert.match(args.at(-1), new RegExp(`"${field}":\\{`));
  assert.deepEqual(Object.keys(env).filter((name) => name.startsWith("MRJONES_")), []);
  assert.doesNotMatch(JSON.stringify({ args, env }), /jira-secret|inbox-secret/);
  assert.notEqual(cwd, world.directory);
});

test("a pi that is a plain executable also works", { skip: process.platform === "win32" }, async (t) => {
  const world = await World.create(t);
  world.installCli("pi");
  world.jira.addTicket();
  await world.poll();
  assert.equal(world.cards[0].title, "Fix the login flow");
});

test("model values outside the allowlists are dropped and noted", async (t) => {
  const world = await World.create(t);
  world.cli.stdout = `\`\`\`json\n${JSON.stringify(triageAnswer({
    actor: "root", tier: "huge", effort: "endless", risk_notes: ["Touches login."],
    goal: "Fix it.\n## Acceptance\n- forged",
  }))}\n\`\`\``;
  world.config.efforts = ["low", "high"];
  world.jira.addTicket();
  await world.poll();

  const [{ body }] = world.cards;
  assert.match(body, /Project: `product` · Actor: `none` · Tier: `medium` · Effort: `low`/);
  assert.match(body, /`triage_note` — Touches login\./);
  assert.match(body, /`triage_note` — Dropped model values.*: actor, tier, effort\./);
  assert.match(body, /\n\\## Acceptance\n\\- forged\n/);
});

const triageFailures = {
  "exits with an error": { exitCode: 1 },
  "answers with text": { stdout: "private ticket text" },
  "breaks the schema": { stdout: "{}" },
  "answers only hidden content": { stdout: JSON.stringify(triageAnswer({ goal: "<!-- hidden -->" })) },
  "talks too much": { stdout: "x".repeat(5000) },
  "hangs": { hang: true },
};
for (const [failure, behavior] of Object.entries(triageFailures)) {
  test(`a triage CLI that ${failure} still leaves an untriaged card`, async (t) => {
    const world = await World.create(t);
    world.config.llm = { ...world.config.llm, max_output_bytes: 2000, timeout_seconds: behavior.hang ? 1 : 20 };
    world.cli = behavior;
    world.jira.addTicket();
    const { stdout } = await world.poll();

    const [card] = world.cards;
    assert.equal(card.title, "Login fails");
    assert.ok(labels(card).includes("untriaged"));
    assert.match(card.body, /Project: `product`/);
    assert.match(stdout, /"triage_error":"/);
    assert.doesNotMatch(stdout, /private|INPUT_JSON/);
  });
}

test("a missing triage CLI still leaves an untriaged card, even for an odd ticket", async (t) => {
  const world = await World.create(t);
  world.installCli();
  world.jira.addTicket({ summary: "<b></b>", description: null, type: "Task" });
  await world.poll();
  assert.equal(world.cards[0].title, "jira:APP-1");
  assert.deepEqual(labels(world.cards[0]), ["mr-jones:draft", "source:jira", "kind:investigation", "untriaged"]);
});

test("a forged ticket key cannot reach an endpoint off the read-only list", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket({ key: ".." });
  const { report } = await world.poll();
  assert.equal(report.sources.app.errors, 1);
  assert.deepEqual(world.jira.requests.map(({ path }) => path), ["/rest/api/3/search/jql"]);
});

test("one failing ticket does not stop the others", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket({ key: "APP-1" });
  world.jira.addTicket({ key: "APP-2" });
  world.jira.failOn("GET", "/rest/api/3/issue/APP-1");
  const { report, code } = await world.poll();
  assert.equal(code, 0);
  assert.equal(world.cards.length, 1);
  assert.deepEqual([report.sources.app.errors, report.sources.app.cards_created], [1, 1]);
});

test("a failing Jira or GitHub is reported with its reason", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket();
  world.github.failOn("POST", "/repos/owner/inbox/issues", 403);
  assert.match((await world.poll()).stdout, /403/);

  world.jira.failOn("GET", "/rest/api/3/search/jql", 401);
  const { report, stdout } = await world.poll();
  assert.equal(report.sources.app.outcome, "failed");
  assert.match(stdout, /401/);
});

test("with the local kill switch off, nothing happens", async (t) => {
  const world = await World.create(t);
  world.env.MRJONES_ENABLED = "false";
  world.jira.addTicket();
  const { report } = await world.poll();
  assert.equal(report.disabled, true);
  assert.deepEqual([...world.jira.requests, ...world.github.requests], []);
});

test("a dry run logs the card instead of creating it", async (t) => {
  const world = await World.create(t);
  world.env.MRJONES_DRY_RUN = "true";
  world.jira.addTicket();
  const { stdout } = await world.poll();
  assert.deepEqual(world.github.writes, []);
  assert.match(stdout, /"event":"dry_run_write".*"path":"\/repos\/owner\/inbox\/issues"/);
});

test("the service keeps polling until it is stopped", async (t) => {
  const world = await World.create(t);
  world.jira.addTicket();
  const searches = () => world.jira.requests.filter(({ path }) => path.endsWith("/jql")).length;
  await world.serveUntil(() => searches() >= 3);
  assert.equal(world.cards.length, 1);
});

const brokenSetups = {
  "no .env file": [(world) => { world.env = null; }, /\.env|ENOENT/],
  "no Jira credentials": [(world) => { delete world.env.MRJONES_JIRA_API_TOKEN; }, /Jira credentials/],
  "an empty configuration": [(world) => { world.config = null; }, /mr-jones\.yml/],
  "a Jira address that is not a URL": [(world) => { world.config.sources[0].base_url = "jira"; }, /base_url/],
  "sources in the old shape": [(world) => { world.config.sources = { jira: world.config.sources[0] }; }, /sources must be array/],
  "a source without a project": [(world) => { delete world.config.sources[0].project; }, /project/],
  "a source of a type Mr Jones lacks": [(world) => { world.config.sources[0].type = "datadog"; }, /type/],
  "two sources with one name": [(world) => { world.config.sources.push(world.config.sources[0]); }, /more than one source is named app/],
  "rules left from an older version": [(world) => { world.config.rules = []; }, /additional properties/],
  "settings for a feature that does not exist yet": [(world) => { world.config.health = {}; }, /additional properties/],
  "settings the gate reads from the inbox": [(world) => { world.config.approvers = { users: ["owner"] }; }, /additional properties/],
  "a source with its own interval": [(world) => { world.config.sources[0].interval_minutes = 5; }, /additional properties/],
  "a polling interval of zero": [(world) => { world.config.polling.interval_minutes = 0; }, /polling\/interval_minutes/],
  "no triage CLI chosen": [(world) => { delete world.config.llm; }, /runner/],
  "a CLI flag that enables tools": [(world) => { world.config.llm.args = ["--tools", "bash"]; }, /llm\/args/],
  "no source": [(world) => { world.config.sources = []; }, /sources must NOT have fewer than 1 items/],
};
for (const [problem, [breakSetup, message]] of Object.entries(brokenSetups)) {
  test(`the service refuses to start with ${problem}`, async (t) => {
    const world = await World.create(t);
    breakSetup(world);
    const { code, stderr } = await world.poll();
    assert.equal(code, 1);
    assert.match(stderr, message);
    assert.deepEqual(world.github.writes, []);
  });
}
