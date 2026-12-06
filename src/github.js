import { isOn } from "./environment.js";
import { log } from "./log.js";

// https://docs.github.com/en/rest/issues/issues#list-repository-issues
const PAGE_SIZE = 100;

class GitHubApi {
  #token;
  // GitHub Actions sets this variable itself.
  #root = { GITHUB_API_URL: "https://api.github.com", ...process.env }.GITHUB_API_URL;

  constructor(token) {
    this.#token = token;
  }

  get(path) {
    return this.#request("GET", path);
  }

  write(method, path, body) {
    return this.#request(method, path, body);
  }

  /** An absent resource is an answer; anything else that fails stays loud. */
  async exists(path) {
    const response = await this.#send("GET", path);
    if (response.status !== 404) this.#assertOk(response, "GET", path);
    return response.ok;
  }

  async #request(method, path, body) {
    const response = await this.#send(method, path, body);
    this.#assertOk(response, method, path);
    return response.json();
  }

  #send(method, path, body) {
    return fetch(this.#root + path, { method, headers: this.#headers(), body: JSON.stringify(body) });
  }

  #assertOk(response, method, path) {
    // The response body may hold issue text, which must not reach the logs.
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${path}`);
  }

  #headers() {
    return {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${this.#token}`,
      "user-agent": "mr-jones",
      "x-github-api-version": "2022-11-28",
    };
  }
}

class DryRunGitHubApi extends GitHubApi {
  async write(method, path) {
    log({ event: "dry_run_write", method, path });
    return { html_url: "(dry run)" };
  }
}

export function gitHubApi(token) {
  return isOn("MRJONES_DRY_RUN") ? new DryRunGitHubApi(token) : new GitHubApi(token);
}

class Issue {
  #api;
  #path;
  #data;

  constructor(api, path, data) {
    this.#api = api;
    this.#path = path;
    this.#data = data;
  }

  get body() {
    return this.#data.body ?? "";
  }

  get url() {
    return this.#data.html_url;
  }

  hasLabel(label) {
    return this.#data.labels.some(({ name }) => name === label);
  }

  comment(body) {
    return this.#api.write("POST", `${this.#path}/comments`, { body });
  }

  addLabel(label) {
    return this.#api.write("POST", `${this.#path}/labels`, { labels: [label] });
  }

  removeLabel(label) {
    return this.#api.write("DELETE", `${this.#path}/labels/${encodeURIComponent(label)}`);
  }

  close() {
    return this.#api.write("PATCH", this.#path, { state: "closed" });
  }
}

export class Repository {
  #name;
  #api;

  constructor(name, api) {
    this.#name = name;
    this.#api = api;
  }

  /** Every issue, open or closed, page by page until a page comes back short. */
  async issues() {
    const issues = [];
    let batch;
    do {
      const page = issues.length / PAGE_SIZE + 1;
      batch = await this.#api.get(`/repos/${this.#name}/issues?state=all&per_page=${PAGE_SIZE}&page=${page}`);
      issues.push(...batch);
    } while (batch.length === PAGE_SIZE);
    return issues;
  }

  async issue(number) {
    const path = `/repos/${this.#name}/issues/${number}`;
    return new Issue(this.#api, path, await this.#api.get(path));
  }

  /** Whether the repository itself defines this label, not any one issue. */
  definesLabel(name) {
    return this.#api.exists(`/repos/${this.#name}/labels/${encodeURIComponent(name)}`);
  }

  /** Returns the URL of the new issue. */
  async createIssue({ title, body, labels }) {
    return (await this.#api.write("POST", `/repos/${this.#name}/issues`, { title, body, labels })).html_url;
  }
}
