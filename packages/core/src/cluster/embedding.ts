import type { AiRunner } from "../runtime/services";

/**
 * L2 embedding mode (design D5). The provider is resolved by the caller; this
 * module only performs the HTTP/binding call, vector normalisation, cosine
 * comparison and the `{model,dim,vector}` centroid contract.
 */

export const DEFAULT_EMBEDDING_THRESHOLD = 0.82;
const EMBEDDING_TIMEOUT_MS = 10_000;

export type EmbeddingErrorCode =
  | "embedding_not_configured"
  | "embedding_call_failed"
  | "embedding_bad_response";

export class EmbeddingError extends Error {
  constructor(
    public code: EmbeddingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "EmbeddingError";
  }
}

export interface EmbeddingProviderConfig {
  type: "openai_compat" | "workers_ai";
  baseUrl?: string | null;
  model: string;
  apiKey?: string | null;
}

export interface EmbeddingDeps {
  fetchFn: typeof fetch;
  ai?: AiRunner;
}

export interface EmbeddingCentroid {
  model: string;
  dim: number;
  vector: number[];
}

export function serializeCentroid(centroid: EmbeddingCentroid): string {
  return JSON.stringify({
    model: centroid.model,
    dim: centroid.dim,
    vector: centroid.vector,
  });
}

export function parseCentroid(raw: string | null): EmbeddingCentroid | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }
    const record = value as {
      model?: unknown;
      dim?: unknown;
      vector?: unknown;
    };
    if (typeof record.model !== "string" || record.model.trim() === "") {
      return null;
    }
    if (
      typeof record.dim !== "number" ||
      !Number.isInteger(record.dim) ||
      record.dim <= 0
    ) {
      return null;
    }
    if (!Array.isArray(record.vector) || record.vector.length !== record.dim) {
      return null;
    }
    if (
      !record.vector.every(
        (item): item is number =>
          typeof item === "number" && Number.isFinite(item),
      )
    ) {
      return null;
    }
    return {
      model: record.model,
      dim: record.dim,
      vector: record.vector,
    };
  } catch {
    return null;
  }
}

export function centroidCompatible(
  centroid: EmbeddingCentroid,
  model: string,
  dim: number,
): boolean {
  return centroid.model === model && centroid.dim === dim;
}

function normalizeVector(vector: number[]): number[] {
  let sum = 0;
  for (const value of vector) sum += value * value;
  const norm = Math.sqrt(sum);
  if (!Number.isFinite(norm) || norm === 0) {
    throw new EmbeddingError(
      "embedding_bad_response",
      "embedding vector has zero or invalid norm",
    );
  }
  return vector.map((value) => value / norm);
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index]! * right[index]!;
    leftNorm += left[index]! * left[index]!;
    rightNorm += right[index]! * right[index]!;
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

/** `c' = normalize((n * c + v) / (n + 1))`. */
export function mergeCentroid(
  previous: EmbeddingCentroid,
  vector: number[],
  n: number,
): EmbeddingCentroid {
  if (vector.length !== previous.dim) {
    throw new EmbeddingError(
      "embedding_bad_response",
      "vector dimension does not match the centroid",
    );
  }
  const count = Math.max(0, Math.trunc(n));
  const merged = previous.vector.map(
    (value, index) => (count * value + vector[index]!) / (count + 1),
  );
  return {
    model: previous.model,
    dim: previous.dim,
    vector: normalizeVector(merged),
  };
}

interface EmbeddingResponse {
  data?: { embedding?: unknown }[];
}

async function embedOpenAiCompat(
  deps: EmbeddingDeps,
  provider: EmbeddingProviderConfig,
  text: string,
): Promise<number[]> {
  const baseUrl = provider.baseUrl;
  if (baseUrl === undefined || baseUrl === null || baseUrl.trim() === "") {
    throw new EmbeddingError(
      "embedding_not_configured",
      "openai_compat embedding provider has no baseUrl",
    );
  }

  const fetchImpl = deps.fetchFn;
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/embeddings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(provider.apiKey === undefined ||
        provider.apiKey === null ||
        provider.apiKey === ""
          ? {}
          : { authorization: `Bearer ${provider.apiKey}` }),
      },
      body: JSON.stringify({ model: provider.model, input: text }),
      signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    });
  } catch {
    throw new EmbeddingError("embedding_call_failed", "embedding request failed");
  }

  if (response.status !== 200) {
    throw new EmbeddingError(
      "embedding_call_failed",
      `embedding returned status ${response.status}`,
    );
  }

  let body: EmbeddingResponse;
  try {
    body = (await response.json()) as EmbeddingResponse;
  } catch {
    throw new EmbeddingError(
      "embedding_bad_response",
      "embedding response is not JSON",
    );
  }
  const embedding = body?.data?.[0]?.embedding;
  if (
    !Array.isArray(embedding) ||
    embedding.length === 0 ||
    !embedding.every(
      (item): item is number => typeof item === "number" && Number.isFinite(item),
    )
  ) {
    throw new EmbeddingError(
      "embedding_bad_response",
      "embedding response has no valid vector",
    );
  }
  return embedding;
}

async function embedWorkersAi(
  deps: EmbeddingDeps,
  provider: EmbeddingProviderConfig,
  text: string,
): Promise<number[]> {
  if (deps.ai === undefined) {
    throw new EmbeddingError(
      "embedding_not_configured",
      "workers_ai binding is missing",
    );
  }

  let result: unknown;
  try {
    result = await deps.ai.run(provider.model, { text: [text] });
  } catch {
    throw new EmbeddingError("embedding_call_failed", "workers_ai call failed");
  }

  const record =
    result !== null && typeof result === "object"
      ? (result as { data?: unknown })
      : undefined;
  const data = record?.data;
  const candidate = Array.isArray(data)
    ? Array.isArray(data[0])
      ? data[0]
      : (data[0] as { embedding?: unknown } | undefined)?.embedding
    : undefined;

  if (
    !Array.isArray(candidate) ||
    candidate.length === 0 ||
    !candidate.every(
      (item): item is number => typeof item === "number" && Number.isFinite(item),
    )
  ) {
    throw new EmbeddingError(
      "embedding_bad_response",
      "workers_ai returned no valid vector",
    );
  }
  return candidate;
}

/** One embedding call through the resolved provider. Throws EmbeddingError. */
export async function embedText(
  deps: EmbeddingDeps,
  provider: EmbeddingProviderConfig,
  text: string,
): Promise<EmbeddingCentroid> {
  if (provider.model.trim() === "") {
    throw new EmbeddingError(
      "embedding_not_configured",
      "provider has no model",
    );
  }

  const vector =
    provider.type === "workers_ai"
      ? await embedWorkersAi(deps, provider, text)
      : await embedOpenAiCompat(deps, provider, text);

  const normalized = normalizeVector(vector);
  return {
    model: provider.model,
    dim: normalized.length,
    vector: normalized,
  };
}

/** Failure-tolerant variant: any error degrades to rule mode. */
export async function tryEmbedText(
  deps: EmbeddingDeps,
  provider: EmbeddingProviderConfig,
  text: string,
): Promise<EmbeddingCentroid | null> {
  try {
    return await embedText(deps, provider, text);
  } catch (error) {
    if (!(error instanceof EmbeddingError)) {
      console.warn("embedding: unexpected failure, falling back to rules", error);
    }
    return null;
  }
}
