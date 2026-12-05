import { readFile } from "node:fs/promises";

import { isOn } from "../environment.js";
import { Repository, gitHubApi } from "../github.js";
import { fail } from "../log.js";
import { sendToLocker } from "./locker.js";
import { release } from "./release.js";

const GATES = new Map([["release", release], ["locker", sendToLocker]]);

async function openGate() {
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
  const gate = GATES.get(event.label.name);
  if (!gate || !isOn("MRJONES_ENABLED")) return;

  const inbox = new Repository(event.repository.full_name, gitHubApi(process.env.GITHUB_TOKEN));
  // Read again: the owner may have edited the card since the event.
  await gate(await inbox.issue(event.issue.number), event.sender.login);
}

await openGate().catch(fail);
