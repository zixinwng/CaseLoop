import { parseArgs } from "node:util";
import type { ConfigFlags } from "./config.js";

/** Malformed command lines exit with code 2. */
export class UsageError extends Error {
  override name = "UsageError";
}

export interface CommandOptions {
  query?: string;
  title?: string;
  description?: string;
  severity?: string;
  source?: string;
  status?: string;
  cursor?: string;
  to?: string;
  format?: string;
  output?: string;
  limit?: string;
  file?: string;
  "dry-run"?: boolean;
  "skip-invalid"?: boolean;
  "root-cause"?: string;
  "signal-bucket"?: string;
  assignee?: string;
  q?: string;
  target?: string;
  "idempotency-key"?: string;
  "max-score"?: string;
  "round-id"?: string;
  "project-id"?: string;
  case?: string[];
}

export interface CliArgs {
  positionals: string[];
  flags: ConfigFlags & { config?: string };
  options: CommandOptions;
  json: boolean;
  help: boolean;
  version: boolean;
}

const OPTIONS = {
  "base-url": { type: "string" },
  token: { type: "string" },
  "api-prefix": { type: "string" },
  timeout: { type: "string" },
  config: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  query: { type: "string" },
  title: { type: "string" },
  description: { type: "string" },
  severity: { type: "string" },
  source: { type: "string" },
  status: { type: "string" },
  cursor: { type: "string" },
  to: { type: "string" },
  format: { type: "string" },
  output: { type: "string", short: "o" },
  limit: { type: "string" },
  file: { type: "string" },
  "dry-run": { type: "boolean" },
  "skip-invalid": { type: "boolean" },
  "root-cause": { type: "string" },
  "signal-bucket": { type: "string" },
  assignee: { type: "string" },
  q: { type: "string" },
  target: { type: "string" },
  "idempotency-key": { type: "string" },
  "max-score": { type: "string" },
  "round-id": { type: "string" },
  "project-id": { type: "string" },
  case: { type: "string", multiple: true },
} as const;

export function parseCliArgs(argv: string[]): CliArgs {
  try {
    const parsed = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    });
    const values = parsed.values;

    return {
      positionals: parsed.positionals,
      flags: {
        baseUrl: values["base-url"],
        token: values.token,
        apiPrefix: values["api-prefix"],
        timeout: values.timeout,
        config: values.config,
      },
      options: {
        query: values.query,
        title: values.title,
        description: values.description,
        severity: values.severity,
        source: values.source,
        status: values.status,
        cursor: values.cursor,
        to: values.to,
        format: values.format,
        output: values.output,
        limit: values.limit,
        file: values.file,
        "dry-run": values["dry-run"],
        "skip-invalid": values["skip-invalid"],
        "root-cause": values["root-cause"],
        "signal-bucket": values["signal-bucket"],
        assignee: values.assignee,
        q: values.q,
        target: values.target,
        "idempotency-key": values["idempotency-key"],
        "max-score": values["max-score"],
        "round-id": values["round-id"],
        "project-id": values["project-id"],
        case: values.case,
      },
      json: values.json ?? false,
      help: values.help ?? false,
      version: values.version ?? false,
    };
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}
