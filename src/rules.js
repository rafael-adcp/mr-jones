/** Every condition must match, and the first matching rule wins. */
export function matchingRule(candidate, rules) {
  return rules.find(({ when }) => Object.entries(when).every(([field, expected]) => candidate[field] === expected));
}
