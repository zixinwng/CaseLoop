import type {
  CaseSignalType,
  ClusterSignalBucket,
} from "../db/schema";
import { normalizeQuery } from "../domain/query-hash";

/**
 * L2 rule-mode clustering (design D5): bucket, character bigrams, token
 * Jaccard and shared stems. Pure and platform-neutral; the assignment layer
 * loads candidates from the database.
 */

export const DEFAULT_RULE_THRESHOLD = 0.65;
export const MAX_RULE_CANDIDATES = 500;

const CJK_CHAR = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
const CJK_RUN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]{2,}/gu;
const LATIN_TOKEN = /[a-z0-9]+/g;
const LATIN_WORD = /[a-z0-9]{4,}/g;

export function signalBucketFor(
  signalType: CaseSignalType | string | null | undefined,
): ClusterSignalBucket {
  switch (signalType) {
    case "zero_result":
      return "zero_result";
    case "low_relevance":
      return "low_relevance";
    case "low_ctr":
      return "low_ctr";
    case "feedback":
      return "feedback";
    default:
      return "mixed";
  }
}

/** Adjacent character pairs of the whitespace-free normalised query. */
export function charBigrams(query: string): Set<string> {
  const compact = normalizeQuery(query).replace(/\s+/gu, "");
  const out = new Set<string>();
  for (let index = 0; index + 1 < compact.length; index += 1) {
    out.add(compact.slice(index, index + 2));
  }
  return out;
}

/** Lowercase latin/digit words plus single CJK characters. */
export function tokenSet(query: string): Set<string> {
  const normalized = normalizeQuery(query);
  const out = new Set<string>();
  for (const token of normalized.match(LATIN_TOKEN) ?? []) out.add(token);
  for (const char of normalized) {
    if (CJK_CHAR.test(char)) out.add(char);
  }
  return out;
}

export function jaccard(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): number {
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const value of left) {
    if (right.has(value)) intersection += 1;
  }
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function ruleSimilarity(left: string, right: string): number {
  return Math.max(
    jaccard(charBigrams(left), charBigrams(right)),
    jaccard(tokenSet(left), tokenSet(right)),
  );
}

function commonPrefixLength(left: string, right: string): number {
  const max = Math.min(left.length, right.length);
  let index = 0;
  while (index < max && left[index] === right[index]) index += 1;
  return index;
}

/**
 * A shared core stem: a latin/digit word of length >= 4 sharing a prefix of
 * length >= 4, or a CJK substring of length >= 2 present in both queries.
 */
export function hasSharedStem(left: string, right: string): boolean {
  const leftNormalized = normalizeQuery(left);
  const rightNormalized = normalizeQuery(right);

  const leftWords = leftNormalized.match(LATIN_WORD) ?? [];
  const rightWords = rightNormalized.match(LATIN_WORD) ?? [];
  for (const a of leftWords) {
    for (const b of rightWords) {
      if (commonPrefixLength(a, b) >= 4) return true;
    }
  }

  const leftRuns = leftNormalized.match(CJK_RUN) ?? [];
  for (const a of leftRuns) {
    for (let index = 0; index + 2 <= a.length; index += 1) {
      if (rightNormalized.includes(a.slice(index, index + 2))) return true;
    }
  }
  return false;
}

export function isRuleMatch(
  left: string,
  right: string,
  threshold = DEFAULT_RULE_THRESHOLD,
): boolean {
  return (
    ruleSimilarity(left, right) >= threshold || hasSharedStem(left, right)
  );
}

export interface RuleCandidate {
  id: string;
  query: string;
  status: string;
  affectedPv: number;
}

/**
 * Pick one active candidate. Callers pass candidates ordered by affected_pv
 * DESC; only the first `limit` (default 500) are considered. Ties break on
 * affected_pv DESC, then id ASC.
 */
export function selectRuleCandidate(
  query: string,
  candidates: readonly RuleCandidate[],
  opts: { threshold?: number; limit?: number } = {},
): RuleCandidate | null {
  const threshold = opts.threshold ?? DEFAULT_RULE_THRESHOLD;
  const limit = opts.limit ?? MAX_RULE_CANDIDATES;

  let best: RuleCandidate | null = null;
  let bestScore = -1;
  let considered = 0;
  for (const candidate of candidates) {
    if (candidate.status === "closed") continue;
    if (considered >= limit) break;
    considered += 1;

    const score = ruleSimilarity(query, candidate.query);
    if (!isRuleMatch(query, candidate.query, threshold)) continue;

    if (
      best === null ||
      score > bestScore ||
      (score === bestScore &&
        (candidate.affectedPv > best.affectedPv ||
          (candidate.affectedPv === best.affectedPv &&
            candidate.id < best.id)))
    ) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}
