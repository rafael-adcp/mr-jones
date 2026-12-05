/** Deterministic flags for the approver. Phase 6 adds the configured patterns. */
export function assessRisk({ sanitize_report: report }) {
  const removed = Object.entries(report).filter(([, count]) => count > 0);
  if (removed.length === 0) return [];
  return [{ name: "hidden_content_removed", detail: `(${removed.map((entry) => entry.join("=")).join(", ")})` }];
}
