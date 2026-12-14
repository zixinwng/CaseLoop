import { describe, expect, it } from "vitest";
import { buildClusterListQuery } from "./governance";

describe("buildClusterListQuery", () => {
  it("returns an empty query string when no filters are set", () => {
    expect(buildClusterListQuery({})).toBe("");
  });

  it("serialises filters, including CSV status values", () => {
    const query = buildClusterListQuery({
      status: ["open", "attributed"],
      rootCauseCategory: "synonym",
      signalBucket: "low_relevance",
      source: "queryjudge",
      assigneeId: "usr_01",
      q: "iphone",
      limit: 20,
      cursor: "eyJhIjoxfQ==",
    });

    expect(query).toBe(
      "?status=open%2Cattributed&root_cause_category=synonym&signal_bucket=low_relevance&source=queryjudge&assignee_id=usr_01&q=iphone&limit=20&cursor=eyJhIjoxfQ%3D%3D",
    );
  });

  it("skips empty strings and undefined values", () => {
    const query = buildClusterListQuery({
      status: [],
      rootCauseCategory: undefined,
      q: "",
      limit: 50,
    });

    expect(query).toBe("?limit=50");
  });
});

describe("attention filter", () => {
  it("serialises the AI attention queue", () => {
    expect(buildClusterListQuery({ attention: "merge_suggestion" })).toBe(
      "?attention=merge_suggestion",
    );
  });
});
