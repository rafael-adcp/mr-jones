import { FakeServer } from "./fake-server.js";

function adf(text) {
  const lines = text.split("\n").flatMap((line) => [{ type: "hardBreak" }, { type: "text", text: line }]).slice(1);
  return { type: "doc", content: [{ type: "paragraph", content: lines }] };
}

export class FakeJira extends FakeServer {
  pageSize = 50;
  /** Which tickets a search's JQL returns. By default, every one. */
  matches = () => true;
  #tickets = [];

  addTicket({ key = "APP-1", summary = "Login fails", description = "It returns a 500.", type = "Bug" } = {}) {
    this.#tickets.push({
      key,
      fields: {
        summary,
        description: description && adf(description),
        issuetype: { name: type },
        updated: "2026-01-02T03:04:05.000Z",
      },
    });
  }

  respond({ path, query }) {
    if (path === "/rest/api/3/search/jql") return [200, this.#page(query.jql, Number(query.nextPageToken ?? 0))];
    const ticket = this.#tickets.find(({ key }) => path === `/rest/api/3/issue/${key}`);
    return ticket ? [200, ticket] : [404, {}];
  }

  #page(jql, start) {
    const tickets = this.#tickets.filter((ticket) => this.matches(jql, ticket));
    const end = start + this.pageSize;
    const more = end < tickets.length || this.pageSize === 0;
    return { issues: tickets.slice(start, end), ...(more && { nextPageToken: String(end) }) };
  }
}
