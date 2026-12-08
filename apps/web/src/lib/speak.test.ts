import { describe, expect, it } from "vitest";
import { guessLang, speakableText } from "./speak";

describe("speakableText", () => {
  it("reads link labels, drops symbols and URLs, and turns table rows into short lines", () => {
    const answer = [
      "## Summary",
      "**Sales** rose 12% in [Daily sales](/tables/abc?row=1).",
      "- Call *Kintamani* about `PO-12`",
      "1. Renew the contract",
      "---",
      "| Supplier | Price |",
      "|---|---:|",
      "| Gayo | Rp 120.000 |",
      "More at https://example.com/report",
    ].join("\n");
    expect(speakableText(answer)).toBe(
      ["Summary", "Sales rose 12% in Daily sales.", "Call Kintamani about PO-12", "1. Renew the contract", "Supplier, Price.", "Gayo, Rp 120.000.", "More at"].join("\n"),
    );
  });
});

describe("guessLang", () => {
  it("picks the voice language from the words used, including mixed answers", () => {
    expect(guessLang("Kamu punya 3 tugas untuk besok dan satu meeting jam 10.")).toBe("id-ID");
    expect(guessLang("You have 3 tasks due today and a meeting with the supplier.")).toBe("en-US");
    expect(guessLang("Besok kamu ada meeting dengan supplier, dan deadline report itu jam 5.")).toBe("id-ID");
  });
});
