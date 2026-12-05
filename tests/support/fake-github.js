import { FakeServer } from "./fake-server.js";

/** Remembers issues, labels and comments, so separate runs share one state. */
export class FakeGitHub extends FakeServer {
  #issues = [];
  #members = new Map();
  #labels = new Set();

  issuesIn(repo) {
    return this.#issues.filter((issue) => issue.repo === repo);
  }

  /** A label the repository itself defines, as Kraken's projects are. */
  defineLabel(repo, name) {
    this.#labels.add(`${repo}/${name}`);
  }

  addIssue(repo, { title = "", body = "", labels = [] }) {
    const number = this.issuesIn(repo).length + 1;
    const issue = {
      repo, number, title, body, state: "open", comments: [],
      labels: labels.map((name) => ({ name })),
      html_url: `https://github.com/${repo}/issues/${number}`,
    };
    this.#issues.push(issue);
    return issue;
  }

  setMembership(team, user, state) {
    this.#members.set(`${team}/${user}`, state);
  }

  respond({ method, path, query, body }) {
    if (path === "/search/issues") return [200, this.#search(query.q)];
    const member = /^\/orgs\/(.+)\/teams\/(.+)\/memberships\/(.+)$/.exec(path);
    if (member) return this.#membership(member.slice(1).join("/"));
    const label = /^\/repos\/([^/]+\/[^/]+)\/labels\/(.+)$/.exec(path);
    if (label) return this.#label(label[1], label[2]);
    const [, repo, number, rest] = /^\/repos\/([^/]+\/[^/]+)\/issues(?:\/(\d+))?(?:\/(.+))?$/.exec(path);
    if (!number) return [201, this.addIssue(repo, body)];
    return this.#change(this.issuesIn(repo)[number - 1], `${method} ${rest ?? ""}`.trim(), body);
  }

  #search(q) {
    const repo = /repo:(\S+)/.exec(q)[1];
    const phrase = /"([^"]+)"/.exec(q)[1];
    return { items: this.issuesIn(repo).filter((issue) => issue.body.includes(`${phrase} `)) };
  }

  #membership(key) {
    return this.#members.has(key) ? [200, { state: this.#members.get(key) }] : [404, {}];
  }

  #label(repo, name) {
    return this.#labels.has(`${repo}/${name}`) ? [200, { name }] : [404, { message: "Not Found" }];
  }

  #change(issue, action, body) {
    if (action === "PATCH") Object.assign(issue, body);
    if (action === "POST comments") issue.comments.push(body.body);
    if (action === "POST labels") issue.labels.push(...body.labels.map((name) => ({ name })));
    if (action.startsWith("DELETE labels/")) {
      issue.labels = issue.labels.filter(({ name }) => action !== `DELETE labels/${name}`);
    }
    return [200, issue];
  }
}
