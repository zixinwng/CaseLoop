import { describe, expect, it } from "vitest";
import "../src/actions/index";
import { getAction, listActions } from "../src/actions/registry";

const REMOVED_PREFIXES = [
  "patrol.",
  "patrolQuery.",
  "patrolTask.",
  "patrolHit.",
  "patrolRun.",
  "regression.",
  "qjsIntegration.",
];

const RETAINED = [
  "case.create",
  "case.list",
  "case.get",
  "case.transition",
  "case.summary",
  "case.export",
  "case.statsByVariant",
  "attribution.run",
  "snapshot.capture",
  "connector.create",
  "llmProvider.create",
  "playbook.get",
  "case.ingest",
  "case.import",
  "case.update",
  "case.get",
  "cluster.list",
  "cluster.get",
  "cluster.update",
  "cluster.merge",
  "cluster.split",
  "cluster.recluster",
  "dashboard.summary",
  "qj.sync",
  "sisterLink.list",
  "sisterLink.create",
  "sisterLink.update",
  "sisterLink.delete",
];

describe("action catalog", () => {
  it("drops every patrol/regression/qj-integration action", () => {
    for (const action of listActions()) {
      for (const prefix of REMOVED_PREFIXES) {
        expect(action.name.startsWith(prefix), action.name).toBe(false);
      }
    }
  });

  it("keeps the attribution/playbook/llmProvider/connector/snapshot/case surface", () => {
    for (const name of RETAINED) {
      expect(getAction(name), name).toBeDefined();
    }
  });

  it("no longer exposes the legacy action names", () => {
    for (const name of [
      "patrol.openCase",
      "patrolQuery.create",
      "patrolTask.run",
      "patrolHit.list",
      "patrolRun.list",
      "regression.run",
      "regression.list",
      "qjsIntegration.set",
      "qjsIntegration.get",
      "qjsIntegration.delete",
    ]) {
      expect(getAction(name), name).toBeUndefined();
    }
  });
});
