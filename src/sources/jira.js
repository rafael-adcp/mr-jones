import { ReadonlyClient } from "../http/readonly-client.js";

// https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/
// https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/
const SEARCH = "/rest/api/3/search/jql";
const ISSUE = "/rest/api/3/issue/";
const ALLOWLIST = [
  { method: "GET", path: /^\/rest\/api\/3\/search\/jql$/ },
  { method: "GET", path: /^\/rest\/api\/3\/issue\/[^/]+$/ },
];
const MAX_PAGES = 100;
const KINDS = ["bug", "support", "feature", "investigation"];
const BLOCKS = ["paragraph", "heading", "blockquote", "codeBlock", "listItem", "tableRow", "hardBreak"];

function authorization({ MRJONES_JIRA_EMAIL: email, MRJONES_JIRA_API_TOKEN: token }) {
  if (!email || !token) throw new Error("Jira credentials are not configured");
  return `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
}

// Relative, because Jira reads absolute dates in the token owner's timezone.
function withinWindow(jql, { from, to }) {
  const [filter, order = ""] = jql.split(/(?=\border\s+by\b)/i);
  const minutes = Math.ceil((to - from) / 60_000);
  return `(${filter.trim()}) AND updated >= "-${minutes}m" ${order}`.trim();
}

// Keeps the text of an Atlassian document, never its marks or attributes.
function plainText({ type, text = "", content = [] }) {
  return text + content.map(plainText).join("") + (BLOCKS.includes(type) ? "\n" : "");
}

/** A source answers poll(window) -> candidates[] and fetch(candidate) -> candidate. */
export class JiraSource {
  #settings;
  #client;

  constructor(settings, environment) {
    this.#settings = settings;
    this.#client = new ReadonlyClient({
      baseUrl: settings.base_url,
      headers: { accept: "application/json", authorization: authorization(environment) },
      allowlist: ALLOWLIST,
    });
  }

  get name() {
    return this.#settings.name;
  }

  get intervalMinutes() {
    return this.#settings.interval_minutes;
  }

  get lookbackMinutes() {
    return this.#settings.lookback_minutes;
  }

  async poll(window) {
    const query = { jql: withinWindow(this.#settings.jql, window), fields: "summary,issuetype,updated" };
    const candidates = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const { issues, nextPageToken } = await this.#client.request("GET", SEARCH, query);
      candidates.push(...issues.map((issue) => this.#candidate(issue)));
      if (!nextPageToken) return candidates;
      query.nextPageToken = nextPageToken;
    }
    throw new Error(`Jira search did not end after ${MAX_PAGES} pages`);
  }

  async fetch({ source_key }) {
    const key = encodeURIComponent(source_key.replace("jira:", ""));
    const fields = "summary,description,issuetype,updated";
    return this.#candidate(await this.#client.request("GET", ISSUE + key, { fields }));
  }

  #candidate({ key, fields }) {
    const type = fields.issuetype.name.toLowerCase();
    return {
      source: "jira",
      source_key: `jira:${key}`,
      project: this.#settings.project,
      source_url: new URL(`/browse/${encodeURIComponent(key)}`, this.#settings.base_url).href,
      title: fields.summary,
      body: plainText(fields.description ?? {}),
      kind_hint: KINDS.find((kind) => type.includes(kind)) ?? null,
      received_at: fields.updated,
    };
  }
}
