import { readFileSync, writeFileSync } from "node:fs";
import { homedir as osHomedir } from "node:os";
import { isAbsolute, join } from "node:path";
import {
  ApiError,
  createClient,
  type CaseExportOutput,
} from "@caseloop/api-client";
import {
  parseCliArgs,
  UsageError,
  type CliArgs,
  type CommandOptions,
} from "./args.js";
import {
  ConfigError,
  configPath,
  readConfigFile,
  redactToken,
  resolveConfig,
  writeConfigFile,
  type ResolvedConfig,
  type StoredConfig,
} from "./config.js";

const VERSION = "0.1.0";

const USAGE = `Usage: cl [global options] <command> [command options]

Commands:
  config path
  config show
  config set --base-url <url> [--token <token>] [--api-prefix <prefix>] [--timeout <ms>]
  case list [--status <status>] [--source <source>] [--severity <severity>] [--cursor <cursor>]
  case get <id>
  case create --query <query> [--title <title>] [--description <text>] [--severity <level>] [--source <source>]
  case transition <id> --to <status>
  cluster list [--status <csv>] [--root-cause <category>] [--signal-bucket <bucket>] [--assignee <id>] [--q <text>] [--limit <n>] [--cursor <cursor>]
  cluster get <cluster_id>
  cluster merge <cluster_id...> [--target <cluster_id>]
  cluster split <cluster_id> --case <case_id> [--case <case_id>...] [--target <cluster_id>] [--title <title>]
  cluster attribute <cluster_id>
  cluster push <cluster_id> [--idempotency-key <key>]
  ingest --file <json> [--source <source>]
  import --file <csv|jsonl> [--format <csv|jsonl>] [--dry-run] [--skip-invalid]
  qj sync --round-id <round_id> [--max-score <score>] [--project-id <id>]
  export cases [--format csv] [-o <file>] [--status <status>] [--source <source>] [--severity <severity>] [--limit <n>]

Global options:
  --base-url <url>       API base URL (defaults to CASELOOP_BASE_URL or config file)
  --token <token>        API token (defaults to CASELOOP_API_TOKEN or config file)
  --api-prefix <prefix>  API prefix (defaults to /v1)
  --timeout <ms>         Request timeout in milliseconds (defaults to 10000)
  --config <path>        Config file path (defaults to ~/.config/caseloop/config.json)
  --json                 Print JSON output
  -h, --help             Show this help
  -v, --version          Show the version
`;

/** The part of @caseloop/api-client the CLI relies on (easy to stub in tests). */
export interface RequestClient {
  request<T = unknown>(
    action: string,
    input?: unknown,
    opts?: { timeoutMs?: number },
  ): Promise<T>;
}

export interface RunDeps {
  client?: RequestClient;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  /** Used to redact secrets when the client is injected by a caller. */
  token?: string;
}

interface Runtime {
  path: string;
  file: StoredConfig;
  config: ResolvedConfig;
}

function loadRuntime(args: CliArgs, deps: RunDeps): Runtime {
  const env = deps.env ?? process.env;
  const home = deps.homedir ?? osHomedir();
  const path = args.flags.config ?? configPath(env, home);
  const file = readConfigFile(path);
  const config = resolveConfig({ flags: args.flags, env, file });
  return { path, file, config };
}

function clientFor(deps: RunDeps, runtime: Runtime): RequestClient {
  if (deps.client !== undefined) return deps.client;

  const { baseUrl, token, apiPrefix, timeoutMs } = runtime.config;
  if (baseUrl === "") {
    throw new UsageError(
      "base URL is required: pass --base-url, set CASELOOP_BASE_URL, or run `cl config set --base-url <url>`.",
    );
  }
  if (token === "") {
    throw new UsageError(
      "API token is required: pass --token, set CASELOOP_API_TOKEN, or run `cl config set --token <token>`.",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new UsageError(
      "base URL must be a valid http(s) URL, for example https://cases.example.com.",
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UsageError(
      "base URL must be a valid http(s) URL, for example https://cases.example.com.",
    );
  }

  return createClient({ baseUrl, token, apiPrefix, timeoutMs });
}

function apiClient(args: CliArgs, deps: RunDeps): RequestClient {
  return clientFor(deps, loadRuntime(args, deps));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function formatCase(value: unknown): string {
  if (!isRecord(value)) return JSON.stringify(value);
  const parts = [
    value.id,
    value.status,
    value.severity,
    value.query ?? value.title,
  ].filter(
    (part): part is string => typeof part === "string" && part.length > 0,
  );
  return parts.length > 0 ? parts.join("  ") : JSON.stringify(value);
}

function formatCaseList(value: unknown): string {
  const rows =
    isRecord(value) && Array.isArray(value.rows) ? value.rows : [];
  if (rows.length === 0) return "No cases.";
  return rows.map(formatCase).join("\n");
}

function formatList(value: unknown): string {
  const rows = Array.isArray(value) ? value : [];
  if (rows.length === 0) return "No rows.";
  return rows.map((row) => JSON.stringify(row)).join("\n");
}

function formatCluster(value: unknown): string {
  if (!isRecord(value)) return JSON.stringify(value);
  const parts = [
    value.cluster_id,
    value.status,
    value.affected_pv === undefined ? undefined : `pv=${value.affected_pv}`,
    value.title,
  ].filter(
    (part): part is string | number =>
      (typeof part === "string" && part.length > 0) ||
      typeof part === "number",
  );
  return parts.length > 0 ? parts.join("  ") : JSON.stringify(value);
}

function formatClusterList(value: unknown): string {
  const rows =
    isRecord(value) && Array.isArray(value.clusters) ? value.clusters : [];
  if (rows.length === 0) return "No clusters.";
  return rows.map(formatCluster).join("\n");
}

function readTextFile(deps: RunDeps, path: string): string {
  const target = isAbsolute(path) ? path : join(deps.cwd, path);
  try {
    return readFileSync(target, "utf8");
  } catch {
    throw new UsageError(`cannot read file: ${path}`);
  }
}

function numberOption(value: string | undefined, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new UsageError(`${label} must be a number.`);
  }
  return parsed;
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2) ?? String(value);
}

function printResult(
  args: CliArgs,
  deps: RunDeps,
  value: unknown,
  human: (value: unknown) => string,
): number {
  if (args.json) {
    deps.stdout(`${JSON.stringify(value, null, 2)}\n`);
  } else {
    deps.stdout(`${human(value)}\n`);
  }
  return 0;
}

function required(value: string | undefined, label: string): string {
  if (value === undefined || value.trim() === "") {
    throw new UsageError(`${label} is required.`);
  }
  return value;
}

function pickInput(
  options: CommandOptions,
  keys: Array<keyof CommandOptions>,
): Record<string, string> {
  const input: Record<string, string> = {};
  for (const key of keys) {
    const value = options[key];
    if (typeof value === "string") input[key] = value;
  }
  return input;
}

async function configCommand(
  args: CliArgs,
  deps: RunDeps,
  sub: string | undefined,
): Promise<number> {
  const env = deps.env ?? process.env;
  const home = deps.homedir ?? osHomedir();
  const path = args.flags.config ?? configPath(env, home);

  switch (sub) {
    case "path":
      deps.stdout(`${path}\n`);
      return 0;

    case "show": {
      const file = readConfigFile(path);
      const config = resolveConfig({ flags: args.flags, env, file });
      const shown = {
        baseUrl: config.baseUrl,
        token: config.token === "" ? "" : "<redacted>",
        apiPrefix: config.apiPrefix,
        timeoutMs: config.timeoutMs,
        configPath: path,
      };
      if (args.json) {
        deps.stdout(`${JSON.stringify(shown, null, 2)}\n`);
      } else {
        deps.stdout(`baseUrl: ${config.baseUrl === "" ? "(unset)" : config.baseUrl}\n`);
        deps.stdout(`token: ${config.token === "" ? "(unset)" : "<redacted>"}\n`);
        deps.stdout(`apiPrefix: ${config.apiPrefix}\n`);
        deps.stdout(`timeoutMs: ${config.timeoutMs}\n`);
        deps.stdout(`configPath: ${path}\n`);
      }
      return 0;
    }

    case "set": {
      const next: StoredConfig = { ...readConfigFile(path) };
      let changed = false;

      if (args.flags.baseUrl !== undefined) {
        next.baseUrl = args.flags.baseUrl.trim();
        changed = true;
      }
      if (args.flags.token !== undefined) {
        next.token = args.flags.token.trim();
        changed = true;
      }
      if (args.flags.apiPrefix !== undefined) {
        next.apiPrefix = resolveConfig({
          flags: { apiPrefix: args.flags.apiPrefix },
        }).apiPrefix;
        changed = true;
      }
      if (args.flags.timeout !== undefined) {
        next.timeoutMs = resolveConfig({
          flags: { timeout: args.flags.timeout },
        }).timeoutMs;
        changed = true;
      }

      if (!changed) {
        throw new UsageError(
          "config set requires at least one of --base-url, --token, --api-prefix, or --timeout.",
        );
      }

      writeConfigFile(path, next);
      if (args.json) {
        deps.stdout(`${JSON.stringify({ path }, null, 2)}\n`);
      } else {
        deps.stdout(`${path}\n`);
      }
      return 0;
    }

    default:
      throw new UsageError(`unknown config command: ${sub ?? "(none)"}`);
  }
}

async function caseCommand(
  args: CliArgs,
  deps: RunDeps,
  sub: string | undefined,
  rest: string[],
): Promise<number> {
  switch (sub) {
    case "list": {
      const input = pickInput(args.options, [
        "status",
        "source",
        "severity",
        "cursor",
      ]);
      const client = apiClient(args, deps);
      const result = await client.request("case.list", input);
      return printResult(args, deps, result, formatCaseList);
    }

    case "get": {
      const id = required(rest[0], "case id");
      const client = apiClient(args, deps);
      const result = await client.request("case.get", { id });
      return printResult(args, deps, result, formatCase);
    }

    case "create": {
      const query = required(args.options.query, "--query");
      const input: Record<string, unknown> = { query };
      for (const key of [
        "title",
        "description",
        "severity",
        "source",
      ] as const) {
        const value = args.options[key];
        if (value !== undefined) input[key] = value;
      }
      const client = apiClient(args, deps);
      const result = await client.request("case.create", input);
      return printResult(args, deps, result, formatCase);
    }

    case "transition": {
      const id = required(rest[0], "case id");
      const to = required(args.options.to, "--to");
      const client = apiClient(args, deps);
      const result = await client.request("case.transition", { id, to });
      return printResult(args, deps, result, formatCase);
    }

    default:
      throw new UsageError(`unknown case command: ${sub ?? "(none)"}`);
  }
}

async function clusterCommand(
  args: CliArgs,
  deps: RunDeps,
  sub: string | undefined,
  rest: string[],
): Promise<number> {
  switch (sub) {
    case "list": {
      const input: Record<string, unknown> = pickInput(args.options, [
        "status",
        "root-cause",
        "signal-bucket",
        "assignee",
        "q",
        "cursor",
      ]);
      // REST contract uses snake_case field names.
      for (const [flag, field] of [
        ["root-cause", "root_cause_category"],
        ["signal-bucket", "signal_bucket"],
        ["assignee", "assignee_id"],
      ] as const) {
        const value = input[flag];
        delete input[flag];
        if (value !== undefined) input[field] = value;
      }
      if (args.options.limit !== undefined) {
        input.limit = numberOption(args.options.limit, "--limit");
      }
      const client = apiClient(args, deps);
      const result = await client.request("cluster.list", input);
      return printResult(args, deps, result, formatClusterList);
    }

    case "get": {
      const clusterId = required(rest[0], "cluster id");
      const client = apiClient(args, deps);
      const result = await client.request("cluster.get", {
        cluster_id: clusterId,
      });
      return printResult(args, deps, result, formatCluster);
    }

    case "merge": {
      const clusterIds = [...new Set(rest)];
      if (clusterIds.length < 2) {
        throw new UsageError(
          "cluster merge requires at least two cluster ids.",
        );
      }
      const input: Record<string, unknown> = { cluster_ids: clusterIds };
      if (args.options.target !== undefined) {
        input.target_cluster_id = args.options.target;
      }
      const client = apiClient(args, deps);
      const result = await client.request("cluster.merge", input);
      return printResult(
        args,
        deps,
        result,
        (value) =>
          isRecord(value) && typeof value.target_cluster_id === "string"
            ? `merged into ${value.target_cluster_id} (${String(value.moved_cases)} case(s) moved)`
            : formatValue(value),
      );
    }

    case "split": {
      const clusterId = required(rest[0], "cluster id");
      const caseIds = args.options.case ?? [];
      if (caseIds.length === 0) {
        throw new UsageError("cluster split requires at least one --case.");
      }
      const input: Record<string, unknown> = {
        cluster_id: clusterId,
        case_ids: caseIds,
      };
      if (args.options.target !== undefined) {
        input.target_cluster_id = args.options.target;
      }
      if (args.options.title !== undefined) {
        input.title = args.options.title;
      }
      const client = apiClient(args, deps);
      const result = await client.request("cluster.split", input);
      return printResult(
        args,
        deps,
        result,
        (value) =>
          isRecord(value) && typeof value.cluster_id === "string"
            ? `moved ${String(value.moved_cases)} case(s) into ${value.cluster_id}`
            : formatValue(value),
      );
    }

    case "attribute": {
      const clusterId = required(rest[0], "cluster id");
      const client = apiClient(args, deps);
      const result = await client.request("cluster.runAttribution", {
        cluster_id: clusterId,
      });
      return printResult(
        args,
        deps,
        result,
        (value) =>
          isRecord(value) && value.enqueued === true
            ? `enqueued attribution for ${clusterId}`
            : `attribution queue unavailable for ${clusterId}`,
      );
    }

    case "push": {
      const clusterId = required(rest[0], "cluster id");
      const input: Record<string, unknown> = { cluster_id: clusterId };
      if (args.options["idempotency-key"] !== undefined) {
        input.idempotency_key = args.options["idempotency-key"];
      }
      const client = apiClient(args, deps);
      const result = await client.request("cluster.pushToRulePilot", input);
      return printResult(
        args,
        deps,
        result,
        (value) =>
          isRecord(value) && typeof value.handoff_id === "string"
            ? `handoff ${value.handoff_id} sent${typeof value.workbench_url === "string" ? ` → ${value.workbench_url}` : ""}`
            : formatValue(value),
      );
    }

    default:
      throw new UsageError(`unknown cluster command: ${sub ?? "(none)"}`);
  }
}

async function ingestCommand(
  args: CliArgs,
  deps: RunDeps,
): Promise<number> {
  const path = required(args.options.file, "--file");
  const content = readTextFile(deps, path);
  let payload: unknown;
  try {
    payload = JSON.parse(content);
  } catch {
    throw new UsageError("--file must contain a JSON ingest batch.");
  }
  if (!isRecord(payload)) {
    throw new UsageError("--file must contain a JSON object.");
  }
  const input: Record<string, unknown> = { ...payload };
  if (args.options.source !== undefined) input.source = args.options.source;

  const client = apiClient(args, deps);
  const result = await client.request("case.ingest", input);
  return printResult(args, deps, result, formatValue);
}

async function importCommand(
  args: CliArgs,
  deps: RunDeps,
): Promise<number> {
  const path = required(args.options.file, "--file");
  const input: Record<string, unknown> = {
    content: readTextFile(deps, path),
  };
  if (args.options.format !== undefined) input.format = args.options.format;
  if (args.options["dry-run"] === true) input.dry_run = true;
  if (args.options["skip-invalid"] === true) input.skip_invalid = true;

  const client = apiClient(args, deps);
  const result = await client.request("case.import", input);
  return printResult(args, deps, result, formatValue);
}

async function qjCommand(
  args: CliArgs,
  deps: RunDeps,
  sub: string | undefined,
): Promise<number> {
  if (sub !== "sync") {
    throw new UsageError(`unknown qj command: ${sub ?? "(none)"}`);
  }
  const roundId = required(args.options["round-id"], "--round-id");
  const input: Record<string, unknown> = { round_id: roundId };
  if (args.options["max-score"] !== undefined) {
    input.max_score = numberOption(args.options["max-score"], "--max-score");
  }
  if (args.options["project-id"] !== undefined) {
    input.project_id = args.options["project-id"];
  }
  const client = apiClient(args, deps);
  const result = await client.request("qj.sync", input);
  return printResult(args, deps, result, formatValue);
}

async function exportCommand(
  args: CliArgs,
  deps: RunDeps,
  sub: string | undefined,
): Promise<number> {
  if (sub !== "cases") {
    throw new UsageError(`unknown export command: ${sub ?? "(none)"}`);
  }

  const format = args.options.format ?? "csv";
  if (format !== "csv") {
    throw new UsageError(
      `unsupported export format: ${format} (only "csv" is supported).`,
    );
  }

  const input: Record<string, unknown> = pickInput(args.options, [
    "status",
    "source",
    "severity",
  ]);
  if (args.options.limit !== undefined) {
    const maxRows = Number(args.options.limit);
    if (!Number.isInteger(maxRows) || maxRows <= 0) {
      throw new UsageError("--limit must be a positive integer.");
    }
    input.maxRows = maxRows;
  }

  const client = apiClient(args, deps);
  const result = await client.request<CaseExportOutput>("case.export", input);

  if (args.options.output !== undefined) {
    const target = isAbsolute(args.options.output)
      ? args.options.output
      : join(deps.cwd, args.options.output);
    writeFileSync(target, result.content);
    if (args.json) {
      deps.stdout(
        `${JSON.stringify(
          {
            path: target,
            rowCount: result.rowCount,
            truncated: result.truncated,
          },
          null,
          2,
        )}\n`,
      );
    } else {
      deps.stdout(`Wrote ${result.rowCount} row(s) to ${target}\n`);
    }
    return 0;
  }

  if (args.json) {
    deps.stdout(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    deps.stdout(result.content);
  }
  return 0;
}

async function dispatch(args: CliArgs, deps: RunDeps): Promise<number> {
  const [command, sub, ...rest] = args.positionals;

  switch (command) {
    case undefined:
      throw new UsageError(`missing command\n\n${USAGE}`);
    case "config":
      return configCommand(args, deps, sub);
    case "case":
      return caseCommand(args, deps, sub, rest);
    case "cluster":
      return clusterCommand(args, deps, sub, rest);
    case "ingest":
      return ingestCommand(args, deps);
    case "import":
      return importCommand(args, deps);
    case "qj":
      return qjCommand(args, deps, sub);
    case "export":
      return exportCommand(args, deps, sub);
    default:
      throw new UsageError(`unknown command: ${command}`);
  }
}

function tokenFor(args: CliArgs, deps: RunDeps): string {
  if (deps.token !== undefined) return deps.token;
  try {
    const env = deps.env ?? process.env;
    const home = deps.homedir ?? osHomedir();
    const path = args.flags.config ?? configPath(env, home);
    return resolveConfig({
      flags: args.flags,
      env,
      file: readConfigFile(path),
    }).token;
  } catch {
    return args.flags.token ?? "";
  }
}

function report(error: unknown, deps: RunDeps, token: string): number {
  let message: string;
  if (error instanceof ApiError) {
    message =
      error.status > 0 ? `${error.code} (status ${error.status})` : error.code;
    if (error.issues !== undefined) {
      try {
        message += ` ${JSON.stringify(error.issues)}`;
      } catch {
        // Ignore non-serializable issues; the code still explains the failure.
      }
    }
  } else if (error instanceof Error) {
    message = error.message;
  } else {
    message = String(error);
  }

  deps.stderr(`error: ${redactToken(message, token)}\n`);
  return error instanceof UsageError || error instanceof ConfigError ? 2 : 1;
}

export async function run(argv: string[], deps: RunDeps): Promise<number> {
  let args: CliArgs;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    return report(error, deps, deps.token ?? "");
  }

  if (args.help) {
    deps.stdout(USAGE);
    return 0;
  }
  if (args.version) {
    deps.stdout(`${VERSION}\n`);
    return 0;
  }

  try {
    return await dispatch(args, deps);
  } catch (error) {
    return report(error, deps, tokenFor(args, deps));
  }
}
