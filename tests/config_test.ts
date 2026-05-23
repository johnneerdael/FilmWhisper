import { assertEquals } from "https://deno.land/std@0.219.0/assert/mod.ts";
import {
  getProviderLabel,
  injectRuntimeEnvConfig,
  normalizeConfig,
  normalizeDebridServices,
} from "../src/lib/config.ts";
import { getService, isSupportedService, listServices } from "../src/lib/debrid/services.ts";

Deno.test("service registry exposes supported StremThru services", () => {
  assertEquals(listServices().map((service) => service.id), [
    "realdebrid",
    "torbox",
    "alldebrid",
    "premiumize",
    "debridlink",
    "debrider",
    "easydebrid",
    "offcloud",
    "pikpak",
  ]);
  assertEquals(getService("realdebrid")?.shortName, "RD");
  assertEquals(getService("premiumize")?.name, "Premiumize");
  assertEquals(isSupportedService("unknown"), false);
});

Deno.test("normalizeDebridServices drops invalid entries and preserves duplicates", () => {
  assertEquals(
    normalizeDebridServices([
      { service: "realdebrid", apiKey: " rd-key " },
      { service: "unknown", apiKey: "bad" },
      { service: "premiumize", apiKey: "" },
      { service: "realdebrid", apiKey: "second" },
    ]),
    [
      { service: "realdebrid", apiKey: "rd-key" },
      { service: "realdebrid", apiKey: "second" },
    ],
  );
});

Deno.test("normalizeConfig ignores premiumizeApiKey and defaults hideUncached", () => {
  const config = normalizeConfig({
    premiumizeApiKey: "legacy",
    debridServices: [{ service: "torbox", apiKey: "tb-key" }],
    bitmagnetTimeout: 3,
    bitmagnetSearchLimit: 200,
  });

  assertEquals("premiumizeApiKey" in config, false);
  assertEquals(config.debridServices, [{ service: "torbox", apiKey: "tb-key" }]);
  assertEquals(config.hideUncached, false);
  assertEquals(config.bitmagnetTimeout, 30);
  assertEquals(config.bitmagnetSearchLimit, 30);
});

Deno.test("getProviderLabel formats compact labels", () => {
  assertEquals(getProviderLabel([{ service: "realdebrid", apiKey: "a" }]), "RD");
  assertEquals(
    getProviderLabel([
      { service: "realdebrid", apiKey: "a" },
      { service: "premiumize", apiKey: "b" },
      { service: "torbox", apiKey: "c" },
    ]),
    "RD+PM+TB",
  );
  assertEquals(
    getProviderLabel([
      { service: "realdebrid", apiKey: "a" },
      { service: "premiumize", apiKey: "b" },
      { service: "torbox", apiKey: "c" },
      { service: "alldebrid", apiKey: "d" },
    ]),
    "4 providers",
  );
});

Deno.test("injectRuntimeEnvConfig supplies server-owned env config", () => {
  const originalBitmagnet = Deno.env.get("BITMAGNET_URL");
  const originalTmdb = Deno.env.get("TMDB_API_KEY");
  try {
    Deno.env.set("BITMAGNET_URL", "http://bitmagnet:3333");
    Deno.env.set("TMDB_API_KEY", "tmdb-key");
    const config = injectRuntimeEnvConfig(normalizeConfig({}));

    assertEquals(config.bitmagnetUrl, "http://bitmagnet:3333");
    assertEquals(config.tmdbApiKey, "tmdb-key");
  } finally {
    if (originalBitmagnet === undefined) Deno.env.delete("BITMAGNET_URL");
    else Deno.env.set("BITMAGNET_URL", originalBitmagnet);
    if (originalTmdb === undefined) Deno.env.delete("TMDB_API_KEY");
    else Deno.env.set("TMDB_API_KEY", originalTmdb);
  }
});
