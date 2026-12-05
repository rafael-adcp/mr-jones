export function log(event) {
  console.log(JSON.stringify({ at: new Date().toISOString(), service: "mr-jones", ...event }));
}

/** Ends the process with an error once pending work, such as sockets, is done. */
export function fail({ message }) {
  console.error(JSON.stringify({ event: "failed", message }));
  process.exitCode = 1;
}
