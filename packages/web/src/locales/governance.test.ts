import { describe, expect, it } from "vitest";
import { i18n } from "../i18n";

const t = i18n.global.t;

describe("governance locale messages", () => {
  it.each([
    "page.dashboard.tiles.openClusters",
    "page.dashboard.distribution.rootCause",
    "page.cases.import.title",
    "page.cases.import.preview.affectedPv",
    "page.clusters.title",
    "page.clusters.confirm.target",
    "page.clusterDetail.attribution.manualHint",
    "page.clusterDetail.split.sameTarget",
    "page.integrations.ingestToken.title",
    "page.integrations.form.autoCloseVerified",
    "case.clusterStatus.open",
    "case.rootCause.synonym",
    "case.signalBucket.mixed",
    "case.signalType.low_ctr",
  ])("resolves %s", (key) => {
    expect(t(key)).not.toBe(key);
  });

  it("interpolates import and cluster summaries", () => {
    expect(
      t("page.cases.import.result.dryRun", {
        total: 10,
        valid: 8,
        invalid: 2,
      }),
    ).toContain("10");

    expect(
      t("page.clusterDetail.notices.reclustered", {
        processed: 5,
        moved: 2,
      }),
    ).toContain("5");
  });
});
