import { readFile } from "node:fs/promises";

import Ajv2020 from "ajv/dist/2020.js";
import yaml from "js-yaml";

import schema from "../schema/config.schema.json" with { type: "json" };

const ajv = new Ajv2020({ allErrors: true, strict: false, useDefaults: true, discriminator: true });
ajv.addFormat("uri", (value) => URL.canParse(value));
const matchesSchema = ajv.compile(schema);

function assertSchema(config) {
  if (matchesSchema(config)) return;
  throw new Error(`Invalid mr-jones.yml: ${ajv.errorsText(matchesSchema.errors, { dataVar: "" })}`);
}

// Names key the cycle report, which JSON Schema cannot keep unique by itself.
function assertUniqueNames({ sources }) {
  const names = sources.map(({ name }) => name);
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated) throw new Error(`Invalid mr-jones.yml: more than one source is named ${repeated}`);
}

export async function loadConfig(path) {
  const config = yaml.load(await readFile(path, "utf8"));
  assertSchema(config);
  assertUniqueNames(config);
  return config;
}
