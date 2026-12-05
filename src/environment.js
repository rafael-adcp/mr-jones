export function isOn(name) {
  return process.env[name] === "true";
}

/** The inbox workflow always sets its lists, if only to an empty string. */
export function listFrom(name) {
  return process.env[name].split(",").map((item) => item.trim()).filter(Boolean);
}
