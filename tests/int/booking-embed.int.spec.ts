import { describe, expect, it } from "vitest";
import { getAllowedReturnUrl, getEmbedOrigins } from "@/plugins/booking/embed";

describe("booking embed", () => {
  it("keeps only valid http(s) origins", () => {
    expect(
      getEmbedOrigins(" https://site.fr/page , http://localhost:4321,javascript:alert(1),pas-une-url,"),
    ).toEqual(["https://site.fr", "http://localhost:4321"]);
    expect(getEmbedOrigins(undefined)).toEqual([]);
  });

  it("accepts a return URL only on an allowed origin", () => {
    const origins = ["https://site.fr"];
    expect(getAllowedReturnUrl("https://site.fr/reserver?x=1", origins)).toBe(
      "https://site.fr/reserver?x=1",
    );
    expect(getAllowedReturnUrl("https://site.fr.evil.com/", origins)).toBeUndefined();
    expect(getAllowedReturnUrl("http://site.fr/", origins)).toBeUndefined();
    expect(getAllowedReturnUrl("javascript:alert(1)", origins)).toBeUndefined();
    expect(getAllowedReturnUrl(42, origins)).toBeUndefined();
  });
});
