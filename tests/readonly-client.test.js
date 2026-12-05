import assert from "node:assert/strict";
import test from "node:test";

import { ReadonlyClient } from "../src/http/readonly-client.js";
import { FakeServer } from "./support/fake-server.js";

// The plan requires this contract for every source client. Mr Jones never
// sends these requests, so no end-to-end test can.
test("anything off the allowlist is refused before any network I/O", async (t) => {
  const server = await new FakeServer().start();
  t.after(() => server.stop());
  server.respond = () => [200, {}];
  const client = new ReadonlyClient({ baseUrl: server.url, headers: {}, allowlist: [{ method: "GET", path: /^\/issue$/ }] });

  for (const [method, path] of [
    ["POST", "/issue"], ["PUT", "/issue"], ["PATCH", "/issue"], ["DELETE", "/issue"],
    ["GET", "/project"], ["GET", "https://other.example/issue"],
  ]) {
    await assert.rejects(client.request(method, path), /read-only allowlist/);
  }
  assert.deepEqual(server.requests, []);

  await client.request("GET", "/issue");
  assert.equal(server.requests.length, 1);
});
