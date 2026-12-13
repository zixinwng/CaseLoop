import type { ClusterStatus } from "../db/schema";

/**
 * Cluster lifecycle (design D7). Cluster status is independent from Case
 * status: a webhook may advance both, while an ordinary Case transition never
 * changes the cluster.
 */
export const CLUSTER_TRANSITIONS: Record<ClusterStatus, ClusterStatus[]> = {
  open: ["attributed", "closed"],
  attributed: ["fixing", "open", "closed"],
  fixing: ["verified", "attributed", "closed"],
  verified: ["closed", "fixing"],
  closed: ["attributed"],
};

export class InvalidClusterTransition extends Error {
  constructor(
    public from: ClusterStatus,
    public to: ClusterStatus,
  ) {
    super(`invalid cluster transition: ${from} -> ${to}`);
    this.name = "InvalidClusterTransition";
  }
}

export function assertClusterTransition(
  from: ClusterStatus,
  to: ClusterStatus,
): void {
  if (!CLUSTER_TRANSITIONS[from].includes(to)) {
    throw new InvalidClusterTransition(from, to);
  }
}

export function allowedClusterTransitions(from: ClusterStatus): ClusterStatus[] {
  return [...CLUSTER_TRANSITIONS[from]];
}

/** Progress rank used by merge: the target keeps the furthest-progressed state. */
export const CLUSTER_STATUS_RANK: Record<ClusterStatus, number> = {
  open: 0,
  attributed: 1,
  fixing: 2,
  verified: 3,
  closed: 4,
};

export function furthestClusterStatus(
  statuses: readonly ClusterStatus[],
  fallback: ClusterStatus = "open",
): ClusterStatus {
  let best = fallback;
  for (const status of statuses) {
    if (CLUSTER_STATUS_RANK[status] > CLUSTER_STATUS_RANK[best]) best = status;
  }
  return best;
}
