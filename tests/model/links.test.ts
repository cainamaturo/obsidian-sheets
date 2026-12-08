import { describe, expect, it } from "vitest";
import { createEmptyWorkbook, setCell } from "../../src/model/document";
import { extractCellLinks, extractWorkbookLinks } from "../../src/model/links";

describe("workbook internal link extraction", () => {
  it("extracts wikilinks with aliases, headings, and embeds", () => {
    expect(extractCellLinks("See [[Welcome]] and [[Notes/Budget#Q1|Q1 Plan]]")).toEqual([
      "Welcome",
      "Notes/Budget",
    ]);
    expect(extractCellLinks("Embed ![[Chart.png]]")).toEqual(["Chart.png"]);
  });

  it("extracts internal Markdown links while ignoring external URLs", () => {
    expect(
      extractCellLinks(
        "Docs [Guide](Guides/Setup.md#install) and [Site](https://obsidian.md) and [Mail](mailto:a@b.com)",
      ),
    ).toEqual(["Guides/Setup.md"]);
  });

  it("deduplicates links across multiple sheets", () => {
    const wb = createEmptyWorkbook({ rowCount: 4, colCount: 3 });
    const s1 = wb.sheets[0]!;
    setCell(s1, 0, 0, { v: "See [[Welcome]]" });
    setCell(s1, 1, 0, { v: "Again [[Welcome|Home]] and [[Summary Note]]" });
    setCell(s1, 2, 0, { v: 1234 });

    expect(extractWorkbookLinks(wb)).toEqual(["Welcome", "Summary Note"]);
  });
});
