import { createServer } from "node:http";

async function readJson(request) {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text ? JSON.parse(text) : undefined;
}

/** A real HTTP server that records every request and can be told to fail. */
export class FakeServer {
  requests = [];
  #failures = new Map();
  #server = createServer((request, response) => this.#answer(request, response));

  async start() {
    await new Promise((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${this.#server.address().port}`;
    return this;
  }

  stop() {
    this.#server.closeAllConnections();
    this.#server.close();
  }

  failOn(method, path, status = 500) {
    this.#failures.set(`${method} ${path}`, status);
  }

  get writes() {
    return this.requests.filter(({ method }) => method !== "GET");
  }

  async #answer(request, response) {
    const url = new URL(request.url, this.url);
    const call = {
      method: request.method,
      path: decodeURIComponent(url.pathname),
      query: Object.fromEntries(url.searchParams),
      headers: request.headers,
      body: await readJson(request),
    };
    this.requests.push(call);
    const status = this.#failures.get(`${call.method} ${call.path}`);
    const [code, body] = status ? [status, { message: "told to fail" }] : this.respond(call);
    response.writeHead(code, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  }
}
