import { describe, expect, it } from "vitest";
import { guardVerdict, itemSources, quoteIn } from "../src/quotes";

const clause = "Design input records are reviewed and approved by the project lead and by Quality Assurance within 14 calendar days of creation.\nImplemented by: CCI-1.";
const item = "requirement: Design inputs are reviewed and approved within 30 days\n- The project lead approves each design input record within 30 days.";

describe("quoteIn", () => {
  it("finds an exact quote in any source", () => {
    expect(quoteIn("within 14 calendar days of creation", [item, clause])).toBe(true);
    expect(quoteIn("approved within 30 days", [item, clause])).toBe(true);
  });
  it("ignores case, smart quotes, list markers, line breaks and trailing punctuation", () => {
    expect(quoteIn("“- The project lead approves each design input record within 30 days.”", [item])).toBe(true);
    expect(quoteIn("within 14 calendar days of creation. Implemented by", [clause])).toBe(true);
  });
  it("accepts ellipses only when every part is in the same source", () => {
    expect(quoteIn("reviewed and approved … within 14 calendar days", [clause])).toBe(true);
    expect(quoteIn("reviewed and approved ... within 7 calendar days", [clause])).toBe(false);
    expect(quoteIn("project lead approves ... 14 calendar days of creation", [item, clause])).toBe(false);
  });
  it("is false for invented or very short quotes", () => {
    expect(quoteIn("approved by the QA manager within 10 days", [item, clause])).toBe(false);
    expect(quoteIn("30 days", [item])).toBe(false);
    expect(quoteIn("", [item])).toBe(false);
  });
});

describe("guardVerdict", () => {
  const itemTexts = [item];
  it("keeps 'unaffected' only with a quote found in the item", () => {
    expect(guardVerdict("unaffected", ["approved within 30 days"], itemTexts)).toBe("unaffected");
    expect(guardVerdict("unaffected", ["within 14 calendar days of creation"], itemTexts)).toBe("uncertain");
    expect(guardVerdict("unaffected", [], itemTexts)).toBe("uncertain");
  });
  it("sets 'affected' back to 'uncertain' when no quote was found, including when none was given", () => {
    expect(guardVerdict("affected", [], itemTexts)).toBe("uncertain");
    expect(guardVerdict("affected", ["b"], itemTexts)).toBe("affected");
  });
  it("leaves other verdicts alone", () => {
    expect(guardVerdict("uncertain", [], itemTexts)).toBe("uncertain");
  });
});

describe("itemSources", () => {
  const title = 'Review "validation" steps';
  const heading = "test: Review \"validation\" steps";
  it("uses the description when there is one, so a generic title can't clear an item", () => {
    const sources = itemSources(title, heading, "Approval within 30 days of the record.");
    expect(guardVerdict("unaffected", ["Review validation steps"], sources)).toBe("uncertain");
    expect(guardVerdict("unaffected", ["approval within 30 days"], sources)).toBe("unaffected");
  });
  it("falls back to the title, also as the prompt shows it (kind prefix, ' for \")", () => {
    const sources = itemSources(title, heading, "  ");
    expect(guardVerdict("unaffected", ["test: Review 'validation' steps"], sources)).toBe("unaffected");
    expect(guardVerdict("unaffected", ['Review "validation" steps'], sources)).toBe("unaffected");
  });
});

describe("quoteIn, formatting left by stripped markup", () => {
  it("ignores a space before punctuation and accepts [...] ellipses", () => {
    expect(quoteIn("approved by QA, then filed", ["approved by QA , then filed in the DHF"])).toBe(true);
    expect(quoteIn("approved by QA [...] filed in the DHF", ["approved by QA , then filed in the DHF"])).toBe(true);
  });
});
