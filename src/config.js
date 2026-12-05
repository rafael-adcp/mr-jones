import { readFile } from "node:fs/promises";

import Ajv2020 from "ajv/dist/2020.js";
import yaml from "js-yaml";

import schema from "../schema/config.schema.json" with { type: "json" };

const ajv = new Ajv2020({ allErrors: true, strict: false, useDefaults: true });
ajv.addFormat("uri", (value) => URL.canParse(value));
const matchesSchema = ajv.compile(schema);

function assertSchema(config) {
  if (matchesSchema(config)) return;
  throw new Error(`Invalid mr-jones.yml: ${ajv.errorsText(matchesSchema.errors, { dataVar: "" })}`);
}

function assertKnownProjects({ rules, projects }) {
  const lost = rules.find(({ project }) => !Object.hasOwn(projects, project));
  if (lost) throw new Error(`Rule "${lost.name}" refers to unknown project "${lost.project}"`);
}

export async function loadConfig(path) {
  const config = yaml.load(await readFile(path, "utf8"));
  assertSchema(config);
  assertKnownProjects(config);
  return config;
}
