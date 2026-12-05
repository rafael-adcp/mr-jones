import { createHmac, timingSafeEqual } from "node:crypto";

function signature({ source_key, created }, key) {
  return createHmac("sha256", key).update(`source_key=${source_key}\ncreated=${created}`).digest("hex");
}

/** Without a key nothing is trusted, since anyone can sign with an empty one. */
export function isSigned(marker, key) {
  if (!key) return false;
  const expected = Buffer.from(signature(marker, key));
  const received = Buffer.from(marker.sig ?? "");
  return expected.length === received.length && timingSafeEqual(expected, received);
}
