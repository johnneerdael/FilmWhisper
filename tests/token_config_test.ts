import { assertEquals } from "https://deno.land/std@0.219.0/assert/mod.ts";
import type { Manifest } from "../src/deps.ts";
import { buildConfigFromFormData } from "../src/handlers/api.ts";

const manifest = {
  config: [
    { key: "bitmagnetTimeout", type: "number", title: "Timeout", default: "30" },
    { key: "bitmagnetSortField", type: "select", title: "Sort", default: "Seeders", options: ["Seeders"] },
    { key: "bitmagnetSortDescending", type: "checkbox", title: "Descending", default: "checked" },
    { key: "bitmagnetSearchLimit", type: "number", title: "Limit", default: "30" },
  ],
} as Manifest;

Deno.test("buildConfigFromFormData excludes Bitmagnet URL and TMDB API key", () => {
  const formData = new FormData();
  formData.set("bitmagnetUrl", "http://should-not-store");
  formData.set("tmdbApiKey", "should-not-store");
  formData.set("premiumizeApiKey", "legacy");
  formData.set("debridService", "realdebrid");
  formData.set("debridApiKey", "rd-key");
  formData.set("hideUncached", "on");

  const config = buildConfigFromFormData(formData, manifest);

  assertEquals("bitmagnetUrl" in config, false);
  assertEquals("tmdbApiKey" in config, false);
  assertEquals("premiumizeApiKey" in config, false);
  assertEquals(config.debridServices, [{ service: "realdebrid", apiKey: "rd-key" }]);
  assertEquals(config.hideUncached, true);
});

Deno.test("buildConfigFromFormData accepts numbered provider fields", () => {
  const formData = new FormData();
  formData.set("debridService_0", "realdebrid");
  formData.set("debridApiKey_0", "rd-key");
  formData.set("debridService_1", "premiumize");
  formData.set("debridApiKey_1", "pm-key");
  formData.set("bitmagnetSearchLimit", "15");

  const config = buildConfigFromFormData(formData, manifest);

  assertEquals(config.debridServices, [
    { service: "realdebrid", apiKey: "rd-key" },
    { service: "premiumize", apiKey: "pm-key" },
  ]);
  assertEquals(config.bitmagnetSearchLimit, 15);
});

Deno.test("buildConfigFromFormData rejects hideUncached without providers", () => {
  const formData = new FormData();
  formData.set("hideUncached", "on");

  try {
    buildConfigFromFormData(formData, manifest);
    throw new Error("expected failure");
  } catch (error) {
    assertEquals(error instanceof Error ? error.message : String(error), "At least one Debrid provider is required when cached-only mode is enabled.");
  }
});
