export async function sendToLocker(issue) {
  if (!issue.hasLabel("mr-jones:draft")) return;
  await issue.comment("Moved to Mr Jones' Locker.");
  await issue.close();
}
