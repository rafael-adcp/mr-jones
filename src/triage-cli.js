import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

// Makes each CLI a prompt that can do nothing but answer. A CLI belongs here
// only if its tools can be disabled, not just left unapproved.
const FLAGS = {
  pi: ["--print", "--no-session", "--no-prompt-templates", "--no-tools"],
  claude: ["--print", "--tools", "", "--no-session-persistence"],
};

// Windows installs pi as a .cmd file, which only a shell can start. Its Node
// launcher sits next to it and needs no shell.
function commandFor(name) {
  const launcher = process.env.PATH.split(delimiter)
    .map((directory) => join(directory, `${name}-launcher.js`))
    .find((path) => existsSync(path));
  return launcher ? [process.execPath, launcher] : [name];
}

function environmentWithoutSecrets() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^MRJONES_/i.test(name)));
}

// The original error quotes the prompt and the CLI's output.
function failWithoutDetails({ code, signal }) {
  throw new Error(`Triage CLI failed (${code ?? signal})`);
}

export class TriageCli {
  #settings;

  constructor(settings) {
    this.#settings = settings;
  }

  /** Answers a prompt from an empty directory that is removed afterwards. */
  async ask(prompt) {
    const directory = await mkdtemp(join(tmpdir(), "mr-jones-triage-"));
    return this.#run(prompt, directory)
      .catch(failWithoutDetails)
      .finally(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }));
  }

  async #run(prompt, cwd) {
    const { runner, args } = this.#settings;
    const [command, ...launcher] = commandFor(runner);
    const running = execute(command, [...launcher, ...FLAGS[runner], ...args, prompt], {
      cwd,
      env: environmentWithoutSecrets(),
      timeout: this.#settings.timeout_seconds * 1000,
      maxBuffer: this.#settings.max_output_bytes,
      windowsHide: true,
    });
    running.child.stdin.end();
    return (await running).stdout;
  }
}
