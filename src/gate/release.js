import { parseCard } from "../card.js";
import { Repository, gitHubApi } from "../github.js";
import { Refusal } from "../refusal.js";
import { assertApprover } from "./approvers.js";
import { krakenTask } from "./kraken-task.js";
import { assertReleasable, assertSafe } from "./release-policy.js";

async function approvedCard(issue, approver, kraken) {
  await assertApprover(approver);
  assertReleasable(issue);
  const card = parseCard(issue.body);
  await assertSafe(card, kraken);
  return card;
}

async function sendToKraken(issue, approver) {
  const { MRJONES_COORDINATION_REPO: name, MRJONES_COORDINATION_TOKEN: token } = process.env;
  const kraken = new Repository(name, gitHubApi(token));
  const card = await approvedCard(issue, approver, kraken);
  const taskUrl = await kraken.createIssue(krakenTask(card, approver, issue.url));
  await issue.addLabel("mr-jones:released");
  await issue.comment(`Released to Kraken: ${taskUrl}`);
  await issue.close();
}

async function explain(issue, error) {
  if (!(error instanceof Refusal)) throw error;
  await issue.comment(`Mr Jones did not release this card: ${error.message}. The \`release\` label was removed.`);
  await issue.removeLabel("release");
}

export function release(issue, approver) {
  return sendToKraken(issue, approver).catch((error) => explain(issue, error));
}
