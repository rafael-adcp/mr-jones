/**
 * Source tokens may be able to write, so every call is checked against an
 * allowlist of { method, path } before any network I/O.
 */
export class ReadonlyClient {
  #baseUrl;
  #headers;
  #allowlist;

  constructor({ baseUrl, headers, allowlist }) {
    this.#baseUrl = new URL(baseUrl);
    this.#headers = headers;
    this.#allowlist = allowlist;
  }

  async request(method, path, query = {}) {
    const url = new URL(path, this.#baseUrl);
    this.#authorize(method, url);
    url.search = new URLSearchParams(query);
    // A redirect could lead off the allowlist.
    const response = await fetch(url, { method, headers: this.#headers, redirect: "error" });
    if (!response.ok) throw new Error(`${url.host} answered ${response.status} to ${method} ${url.pathname}`);
    return response.json();
  }

  #authorize(method, { origin, pathname }) {
    const listed = this.#allowlist.some((rule) => rule.method === method && rule.path.test(pathname));
    if (listed && origin === this.#baseUrl.origin) return;
    throw new Error(`${method} ${pathname} is not on the read-only allowlist`);
  }
}
