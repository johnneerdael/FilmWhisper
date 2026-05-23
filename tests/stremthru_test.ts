import { assertEquals, assertNotEquals } from "https://deno.land/std@0.219.0/assert/mod.ts";
import {
  addStoreTorz,
  checkStoreTorz,
  generateStoreLink,
  getUserHash,
  mapTorzItem,
  normalizeStoreFile,
} from "../src/lib/debrid/stremthru.ts";

const entry = { service: "realdebrid", apiKey: "secret-token" };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

Deno.test("normalizeStoreFile maps StremThru file shape", () => {
  assertEquals(normalizeStoreFile({ index: 2, path: "/Show/S01E02.mkv", size: 123, link: "store-link" }), {
    id: 2,
    index: 2,
    name: "S01E02.mkv",
    path: "/Show/S01E02.mkv",
    size: 123,
    url: "store-link",
    ready: true,
  });
});

Deno.test("mapTorzItem marks cached status and lowercases hash", () => {
  const mapped = mapTorzItem({
    hash: "ABCDEF",
    status: "downloaded",
    files: [{ index: 0, name: "Movie.mkv", size: 10, link: "link" }],
  });

  assertEquals(mapped.hash, "abcdef");
  assertEquals(mapped.isCached, true);
  assertEquals(mapped.files[0].name, "Movie.mkv");
});

Deno.test("checkStoreTorz sends headers and maps results by hash", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return Promise.resolve(jsonResponse({
      data: {
        items: [
          { hash: "hash-a", status: "cached", files: [{ index: 0, name: "A.mkv", link: "a" }] },
          { hash: "hash-b", status: "queued", files: [] },
        ],
      },
    }));
  };

  const result = await checkStoreTorz(["hash-a", "hash-b"], entry, {
    fetchImpl,
    stremthruUrl: "https://st.example",
    cache: false,
  });

  assertEquals(calls[0].url, "https://st.example/v0/store/torz/check?hash=hash-a,hash-b");
  const headers = calls[0].init?.headers as Record<string, string>;
  assertEquals(headers["X-StremThru-Store-Name"], "realdebrid");
  assertEquals(headers["X-StremThru-Store-Authorization"], "Bearer secret-token");
  assertEquals(result["hash-a"].isCached, true);
  assertEquals(result["hash-b"].isCached, false);
});

Deno.test("checkStoreTorz returns empty results on provider failure", async () => {
  const result = await checkStoreTorz(["hash-a"], entry, {
    fetchImpl: () => {
      throw Object.assign(new Error("rate limited"), { status: 429 });
    },
    stremthruUrl: "https://st.example",
    cache: false,
  });

  assertEquals(result, {});
});

Deno.test("addStoreTorz posts magnet payload", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const result = await addStoreTorz("magnet:?xt=urn:btih:hash", entry, {
    stremthruUrl: "https://st.example",
    fetchImpl: (url, init) => {
      calls.push({ url: String(url), init });
      return Promise.resolve(jsonResponse({ data: { hash: "hash", status: "cached", files: [] } }));
    },
  });

  assertEquals(calls[0].url, "https://st.example/v0/store/torz");
  assertEquals(calls[0].init?.method, "POST");
  assertEquals(calls[0].init?.body, JSON.stringify({ link: "magnet:?xt=urn:btih:hash" }));
  assertEquals(result.hash, "hash");
});

Deno.test("generateStoreLink returns direct link", async () => {
  const link = await generateStoreLink("store-link", entry, {
    stremthruUrl: "https://st.example",
    fetchImpl: () => Promise.resolve(jsonResponse({ data: { link: "https://cdn.example/movie.mkv" } })),
  });
  assertEquals(link, "https://cdn.example/movie.mkv");
});

Deno.test("getUserHash is stable and does not expose token", async () => {
  const hash = await getUserHash(entry);
  assertEquals(hash.length, 64);
  assertNotEquals(hash, entry.apiKey);
});
