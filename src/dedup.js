/** Cards are the only state: a source key is taken once a card's marker holds it. */
export async function isCarded(inbox, sourceKey) {
  return (await inbox.search(`source_key=${sourceKey}`)).length > 0;
}
