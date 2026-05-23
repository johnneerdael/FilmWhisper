import { assertEquals } from "https://deno.land/std@0.219.0/assert/mod.ts";
import { buildStreamCacheKey, getRuntimeConfigOrResponse } from "../src/handlers/stream.ts";
import { normalizeConfig } from "../src/lib/config.ts";

Deno.test("getRuntimeConfigOrResponse returns server error when BITMAGNET_URL is missing", () => {
  const original = Deno.env.get("BITMAGNET_URL");
  try {
    Deno.env.delete("BITMAGNET_URL");
    const result = getRuntimeConfigOrResponse(normalizeConfig({}));
    assertEquals(result instanceof Response, true);
    assertEquals((result as Response).status, 500);
  } finally {
    if (original !== undefined) Deno.env.set("BITMAGNET_URL", original);
  }
});

Deno.test("buildStreamCacheKey includes hideUncached and provider identity", async () => {
  const key = await buildStreamCacheKey(
    { imdbId: "tt123", searchType: "movie" },
    normalizeConfig({
      hideUncached: true,
      debridServices: [
        { service: "realdebrid", apiKey: "rd-key" },
        { service: "premiumize", apiKey: "pm-key" },
      ],
    }),
  );

  assertEquals(key[0], "stream_tt123");
  assertEquals(key[3], "cached");
  assertEquals(typeof key[4], "string");
});
