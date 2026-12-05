// Preloaded into long-running services so they exit cleanly and report coverage.
process.once("message", () => process.exit());
process.channel.unref();
