import { assertEquals } from "https://deno.land/std@0.219.0/assert/mod.ts";
import type { TorrentInfo } from "../src/lib/bitmagnet/functions.ts";
import type { ParsedId } from "../src/lib/stremio_helpers.ts";
import { createStreamsFromTorrentsWithProviders } from "../src/lib/stream_builder.ts";
import type { UserConfig } from "../src/types.ts";

const parsedMovie: ParsedId = { imdbId: "tt123", searchType: "movie" };
const torrents: TorrentInfo[] = [
  {
    title: "Movie A",
    magnetUrl: "magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    size: 100,
    resolution: "1080p",
    seeders: 10,
    peers: 1,
    videoCodec: "H264",
    videoSource: "WEB",
    languages: ["English"],
    files: [{ path: "Movie A.mkv", size: 100, index: 0 }],
  },
  {
    title: "Movie B",
    magnetUrl: "magnet:?xt=urn:btih:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    size: 200,
    resolution: "720p",
    seeders: 5,
    peers: 1,
    videoCodec: "H265",
    videoSource: "BluRay",
    languages: [],
    files: [{ path: "Movie B.mkv", size: 200, index: 0 }],
  },
];

function baseConfig(overrides: Partial<UserConfig> = {}): UserConfig {
  return {
    debridServices: [{ service: "realdebrid", apiKey: "rd-key" }],
    hideUncached: false,
    bitmagnetTimeout: 30,
    bitmagnetSortField: "Seeders",
    bitmagnetSortDescending: true,
    bitmagnetSearchLimit: 30,
    ...overrides,
  };
}

Deno.test("creates cached provider streams and fallback torrent streams", async () => {
  const streams = await createStreamsFromTorrentsWithProviders(torrents, parsedMovie, "Movie", baseConfig(), {
    getTrackers: () => Promise.resolve([]),
    checkStoreTorz: () => Promise.resolve({
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": {
        hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        status: "cached",
        isCached: true,
        isPending: false,
        isFailed: false,
        files: [{ id: 0, index: 0, name: "Movie A.mkv", path: "Movie A.mkv", size: 100, url: "store-link", ready: true }],
      },
    }),
    generateStoreLink: () => Promise.resolve("https://cdn.example/movie-a.mkv"),
  });

  assertEquals(streams.map((stream) => stream.name), ["[RD+] FW Bitmagnet", "[TORRENT] FW Bitmagnet"]);
  assertEquals(streams[0].url, "https://cdn.example/movie-a.mkv");
});

Deno.test("hideUncached suppresses torrent fallback streams", async () => {
  const streams = await createStreamsFromTorrentsWithProviders(torrents, parsedMovie, "Movie", baseConfig({ hideUncached: true }), {
    getTrackers: () => Promise.resolve([]),
    checkStoreTorz: () => Promise.resolve({}),
    generateStoreLink: () => Promise.resolve(""),
  });

  assertEquals(streams, []);
});

Deno.test("emits cached streams for multiple providers", async () => {
  const streams = await createStreamsFromTorrentsWithProviders(torrents.slice(0, 1), parsedMovie, "Movie", baseConfig({
    debridServices: [
      { service: "realdebrid", apiKey: "rd-key" },
      { service: "premiumize", apiKey: "pm-key" },
    ],
    hideUncached: true,
  }), {
    getTrackers: () => Promise.resolve([]),
    checkStoreTorz: () => Promise.resolve({
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": {
        hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        status: "cached",
        isCached: true,
        isPending: false,
        isFailed: false,
        files: [{ id: 0, index: 0, name: "Movie A.mkv", path: "Movie A.mkv", size: 100, url: "store-link", ready: true }],
      },
    }),
    generateStoreLink: (_link, service) => Promise.resolve(`https://cdn.example/${service.service}.mkv`),
  });

  assertEquals(streams.map((stream) => stream.name), ["[RD+] FW Bitmagnet", "[PM+] FW Bitmagnet"]);
  assertEquals(streams.map((stream) => stream.url), ["https://cdn.example/realdebrid.mkv", "https://cdn.example/premiumize.mkv"]);
});
