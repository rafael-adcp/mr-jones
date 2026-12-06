const SOURCE_KEY = /<!-- mr-jones:v1 [^>]*?\bsource_key=(\S+)/;

/**
 * Cards are the only state: a source key is taken once a card's marker holds it.
 * Listing the inbox, open and closed, sees a card the moment it exists, which the
 * search index does not, and costs a few calls per cycle instead of one per ticket.
 */
export async function cardedKeys(inbox) {
  const keys = (await inbox.issues()).map(({ body }) => SOURCE_KEY.exec(body)?.[1]);
  return new Set(keys.filter(Boolean));
}
