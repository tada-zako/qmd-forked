import { describe, expect, test } from "vitest";
import { buildRrfTrace, reciprocalRankFusion, type RankedResult } from "../src/store";

describe("buildRrfTrace", () => {
  test("matches reciprocalRankFusion totals and records per-list contributions", () => {
    const list1: RankedResult[] = [
      { file: "qmd://docs/a.md", displayPath: "docs/a.md", title: "A", body: "", score: 0.92 },
      { file: "qmd://docs/b.md", displayPath: "docs/b.md", title: "B", body: "", score: 0.81 },
    ];
    const list2: RankedResult[] = [
      { file: "qmd://docs/b.md", displayPath: "docs/b.md", title: "B", body: "", score: 0.77 },
      { file: "qmd://docs/a.md", displayPath: "docs/a.md", title: "A", body: "", score: 0.65 },
    ];

    const weights = [2.0, 1.0];
    const traces = buildRrfTrace(
      [list1, list2],
      weights,
      [
        { source: "fts", queryType: "lex", query: "lex query" },
        { source: "vec", queryType: "vec", query: "vec query" },
      ]
    );
    const fused = reciprocalRankFusion([list1, list2], weights);

    for (const result of fused) {
      const trace = traces.get(result.file);
      expect(trace).toBeDefined();
      expect(trace!.totalScore).toBeCloseTo(result.score, 10);
    }

    const aTrace = traces.get("qmd://docs/a.md")!;
    expect(aTrace.contributions).toHaveLength(2);
    expect(aTrace.contributions[0]?.source).toBe("fts");
    expect(aTrace.contributions[1]?.source).toBe("vec");
    expect(aTrace.topRank).toBe(1);
    expect(aTrace.topRankBonus).toBeCloseTo(0.05, 10);
  });

  test("applies top-rank bonus thresholds correctly", () => {
    const list: RankedResult[] = [
      { file: "qmd://docs/r1.md", displayPath: "docs/r1.md", title: "R1", body: "", score: 0.9 },
      { file: "qmd://docs/r2.md", displayPath: "docs/r2.md", title: "R2", body: "", score: 0.8 },
      { file: "qmd://docs/r3.md", displayPath: "docs/r3.md", title: "R3", body: "", score: 0.7 },
      { file: "qmd://docs/r4.md", displayPath: "docs/r4.md", title: "R4", body: "", score: 0.6 },
    ];

    const traces = buildRrfTrace([list], [1.0], [{ source: "fts", queryType: "lex", query: "rank" }]);

    expect(traces.get("qmd://docs/r1.md")?.topRankBonus).toBeCloseTo(0.05, 10);
    expect(traces.get("qmd://docs/r2.md")?.topRankBonus).toBeCloseTo(0.02, 10);
    expect(traces.get("qmd://docs/r3.md")?.topRankBonus).toBeCloseTo(0.02, 10);
    expect(traces.get("qmd://docs/r4.md")?.topRankBonus).toBeCloseTo(0.0, 10);
  });

  test("semantic weights boost original lists over lex expansion regardless of list order", () => {
    const originalFts: RankedResult[] = [
      { file: "qmd://docs/shared.md", displayPath: "docs/shared.md", title: "Shared", body: "", score: 0.95 },
      { file: "qmd://docs/fts-only.md", displayPath: "docs/fts-only.md", title: "FtsOnly", body: "", score: 0.90 },
    ];
    const lexFts: RankedResult[] = [
      { file: "qmd://docs/shared.md", displayPath: "docs/shared.md", title: "Shared", body: "", score: 0.92 },
      { file: "qmd://docs/lex-only.md", displayPath: "docs/lex-only.md", title: "LexOnly", body: "", score: 0.89 },
    ];
    const originalVec: RankedResult[] = [
      { file: "qmd://docs/shared.md", displayPath: "docs/shared.md", title: "Shared", body: "", score: 0.88 },
      { file: "qmd://docs/vec-only.md", displayPath: "docs/vec-only.md", title: "VecOnly", body: "", score: 0.87 },
    ];

    const listMeta = [
      { source: "fts", queryType: "original", query: "q" } as const,
      { source: "fts", queryType: "lex", query: "q expanded" } as const,
      { source: "vec", queryType: "original", query: "q" } as const,
    ];

    const semanticWeights = listMeta.map(meta => meta.queryType === "original" ? 2.0 : 1.0);
    expect(semanticWeights).toEqual([2.0, 1.0, 2.0]);

    const traces = buildRrfTrace([originalFts, lexFts, originalVec], semanticWeights, listMeta);
    const sharedTrace = traces.get("qmd://docs/shared.md");
    expect(sharedTrace).toBeDefined();

    const byType = new Map(sharedTrace!.contributions.map(c => [c.queryType, c.weight]));
    expect(byType.get("original")).toBe(2.0);
    expect(byType.get("lex")).toBe(1.0);

    // Regression guard: semantic weighting should outrank old positional weighting for vec-only docs.
    const positional = reciprocalRankFusion(
      [originalFts, lexFts, originalVec],
      [2.0, 2.0, 1.0],
    );
    const semantic = reciprocalRankFusion(
      [originalFts, lexFts, originalVec],
      semanticWeights,
    );

    const scoreOf = (rows: RankedResult[], file: string) => rows.find(r => r.file === file)?.score ?? 0;
    expect(scoreOf(semantic, "qmd://docs/vec-only.md")).toBeGreaterThan(scoreOf(positional, "qmd://docs/vec-only.md"));
  });
});
