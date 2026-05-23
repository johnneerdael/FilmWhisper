# Filmwhisper StremThru Multi-Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Filmwhisper's native Premiumize path with a Deno StremThru `debridServices[]` model, move Bitmagnet/TMDB secrets to environment variables, and enforce strict cached-only filtering.

**Architecture:** Add typed provider registry, config normalizer, env runtime injector, and StremThru client modules under `src/lib/`. Refactor stream creation so Bitmagnet search remains unchanged, cached provider streams are emitted through StremThru, and torrent/P2P fallback is emitted only when `hideUncached` is false.

**Tech Stack:** Deno TypeScript, Stremio addon SDK types, Web Fetch API, Deno test runner, existing JWE crypto module, Bitmagnet GraphQL.

---

## File Structure

- Create `src/lib/debrid/services.ts`: supported StremThru provider registry.
- Create `src/lib/config.ts`: config normalization, `debridServices[]` parsing, provider-label helpers, and server env injection.
- Create `src/lib/debrid/stremthru.ts`: Deno StremThru HTTP client and file/status mapping.
- Create `src/lib/stream_builder.ts`: provider stream expansion and torrent fallback creation helpers extracted from `stremio_helpers.ts`.
- Modify `src/types.ts`: replace `premiumizeApiKey` with `debridServices`, `hideUncached`, and runtime env fields.
- Modify `src/lib/crypto.ts`: decrypt into normalized user config without Bitmagnet URL or TMDB API key.
- Modify `src/handlers/api.ts`: parse repeatable provider form fields and do not put Bitmagnet/TMDB env values in encrypted tokens.
- Modify `src/handlers/configure.ts`: custom render debrid provider rows and remove Bitmagnet URL, TMDB API, and Premiumize API fields.
- Modify `src/main.ts`: remove Bitmagnet/TMDB manifest config fields.
- Modify `src/handlers/stream.ts`: inject required server env config and include relevant config in stream cache key.
- Modify `src/lib/stremio_helpers.ts`: remove native Premiumize logic and call new stream builder.
- Modify `deno.json`: add `test` and `check` tasks.
- Create tests under `tests/`.
- Modify `README.md` and `.env.example`.

## Task 1: Config Types, Provider Registry, and Normalization

**Files:**
- Modify: `deno.json`
- Modify: `src/types.ts`
- Create: `src/lib/debrid/services.ts`
- Create: `src/lib/config.ts`
- Create: `tests/config_test.ts`

- [ ] **Step 1: Add failing config tests**

Create `tests/config_test.ts`:

```ts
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
```

- [ ] **Step 2: Add Deno tasks and run failing tests**

Modify `deno.json`:

```json
{
  "tasks": {
    "dev": "deno run --unstable-kv --allow-env --allow-read --allow-write --allow-net --watch src/main.ts",
    "test": "deno test --unstable-kv --allow-env --allow-read --allow-write --allow-net",
    "check": "deno check src/main.ts"
  },
  "imports": {
    "stremio-addon-sdk": "jsr:@mkcfdc/stremio-addon-sdk@^0.1.2",
    "jose": "https://deno.land/x/jose@v5.2.3/index.ts"
  }
}
```

Run: `deno task test`

Expected: FAIL with module-not-found errors for `src/lib/config.ts` and `src/lib/debrid/services.ts`.

- [ ] **Step 3: Update config types**

Replace `src/types.ts` with:

```ts
export interface DebridServiceConfig {
    service: string;
    apiKey: string;
}

export interface UserConfig {
    debridServices: DebridServiceConfig[];
    hideUncached: boolean;
    bitmagnetTimeout: number;
    bitmagnetSortField: string;
    bitmagnetSortDescending: boolean;
    bitmagnetSearchLimit: number;
}

export interface RuntimeConfig extends UserConfig {
    bitmagnetUrl: string;
    tmdbApiKey?: string;
}

export type Config = RuntimeConfig;
```

- [ ] **Step 4: Implement provider registry**

Create `src/lib/debrid/services.ts`:

```ts
export interface DebridService {
  id: string;
  name: string;
  shortName: string;
  href: { value: string; label: string };
}

export const SERVICES: DebridService[] = [
  { id: "realdebrid", name: "RealDebrid", shortName: "RD", href: { value: "https://real-debrid.com/apitoken", label: "Get API Key Here" } },
  { id: "torbox", name: "TorBox", shortName: "TB", href: { value: "https://torbox.app/settings", label: "Get API Key Here" } },
  { id: "alldebrid", name: "AllDebrid", shortName: "AD", href: { value: "https://alldebrid.com/apikeys", label: "Get API Key Here" } },
  { id: "premiumize", name: "Premiumize", shortName: "PM", href: { value: "https://www.premiumize.me/account", label: "Get API Key Here" } },
  { id: "debridlink", name: "Debrid-Link", shortName: "DL", href: { value: "https://debrid-link.com/webapp/apikey", label: "Get API Key Here" } },
  { id: "debrider", name: "Debrider", shortName: "DB", href: { value: "https://debrider.app", label: "Get API Key Here" } },
  { id: "easydebrid", name: "EasyDebrid", shortName: "ED", href: { value: "https://easydebrid.com", label: "Get API Key Here" } },
  { id: "offcloud", name: "Offcloud", shortName: "OC", href: { value: "https://offcloud.com", label: "Get API Key Here" } },
  { id: "pikpak", name: "PikPak", shortName: "PP", href: { value: "https://mypikpak.com", label: "Get API Key Here" } },
];

export function listServices(): DebridService[] {
  return SERVICES.map((service) => ({ ...service, href: { ...service.href } }));
}

export function getService(id: string | undefined): DebridService | null {
  return SERVICES.find((service) => service.id === id) || null;
}

export function isSupportedService(id: string | undefined): boolean {
  return getService(id) !== null;
}
```

- [ ] **Step 5: Implement config normalizer**

Create `src/lib/config.ts`:

```ts
import type { DebridServiceConfig, RuntimeConfig, UserConfig } from "../types.ts";
import { getService } from "./debrid/services.ts";

const DEFAULT_USER_CONFIG: UserConfig = {
  debridServices: [],
  hideUncached: false,
  bitmagnetTimeout: 30,
  bitmagnetSortField: "Seeders",
  bitmagnetSortDescending: true,
  bitmagnetSearchLimit: 30,
};

export function normalizeDebridServices(input: unknown): DebridServiceConfig[] {
  if (!Array.isArray(input)) return [];
  return input.reduce<DebridServiceConfig[]>((services, entry) => {
    if (!entry || typeof entry !== "object") return services;
    const record = entry as Record<string, unknown>;
    const service = getService(typeof record.service === "string" ? record.service : undefined);
    const apiKey = typeof record.apiKey === "string" ? record.apiKey.trim() : "";
    if (!service || !apiKey) return services;
    services.push({ service: service.id, apiKey });
    return services;
  }, []);
}

function parseNumber(value: unknown, fallback: number, min: number, max?: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  if (max !== undefined && parsed > max) return fallback;
  return parsed;
}

export function normalizeConfig(input: unknown): UserConfig {
  const record = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    ...DEFAULT_USER_CONFIG,
    debridServices: normalizeDebridServices(record.debridServices),
    hideUncached: record.hideUncached === true || record.hideUncached === "on",
    bitmagnetTimeout: parseNumber(record.bitmagnetTimeout, DEFAULT_USER_CONFIG.bitmagnetTimeout, 5),
    bitmagnetSortField: typeof record.bitmagnetSortField === "string" && record.bitmagnetSortField
      ? record.bitmagnetSortField
      : DEFAULT_USER_CONFIG.bitmagnetSortField,
    bitmagnetSortDescending: typeof record.bitmagnetSortDescending === "boolean"
      ? record.bitmagnetSortDescending
      : record.bitmagnetSortDescending === undefined
        ? DEFAULT_USER_CONFIG.bitmagnetSortDescending
        : record.bitmagnetSortDescending === "on",
    bitmagnetSearchLimit: parseNumber(record.bitmagnetSearchLimit, DEFAULT_USER_CONFIG.bitmagnetSearchLimit, 1, 100),
  };
}

export function injectRuntimeEnvConfig(userConfig: UserConfig): RuntimeConfig {
  const bitmagnetUrl = Deno.env.get("BITMAGNET_URL") || "";
  return {
    ...userConfig,
    bitmagnetUrl,
    tmdbApiKey: Deno.env.get("TMDB_API_KEY") || undefined,
  };
}

export function getProviderLabel(debridServices: DebridServiceConfig[]): string {
  const labels = normalizeDebridServices(debridServices)
    .map((entry) => getService(entry.service)?.shortName)
    .filter((label): label is string => Boolean(label));
  if (labels.length <= 3) return labels.join("+");
  return `${labels.length} providers`;
}
```

- [ ] **Step 6: Run tests and commit**

Run: `deno task test`

Expected: PASS for `config_test.ts`.

Commit:

```bash
git add deno.json src/types.ts src/lib/debrid/services.ts src/lib/config.ts tests/config_test.ts
git commit -m "feat: add stremthru provider config model"
```

## Task 2: StremThru Client

**Files:**
- Create: `src/lib/debrid/stremthru.ts`
- Create: `tests/stremthru_test.ts`

- [ ] **Step 1: Add failing StremThru tests**

Create `tests/stremthru_test.ts`:

```ts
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
```

- [ ] **Step 2: Run failing tests**

Run: `deno task test`

Expected: FAIL with module-not-found for `src/lib/debrid/stremthru.ts`.

- [ ] **Step 3: Implement StremThru client**

Create `src/lib/debrid/stremthru.ts`:

```ts
import type { DebridServiceConfig } from "../../types.ts";

export interface StremThruFile {
  id: number;
  index: number;
  name: string;
  path: string;
  size: number;
  url: string;
  ready: boolean;
}

export interface TorzItem {
  hash: string;
  status: string;
  isCached: boolean;
  isPending: boolean;
  isFailed: boolean;
  files: StremThruFile[];
}

export interface StremThruOptions {
  stremthruUrl?: string;
  fetchImpl?: typeof fetch;
  cache?: boolean;
  chunkSize?: number;
}

const PENDING_STATUSES = new Set(["queued", "downloading", "processing", "uploading"]);
const READY_STATUSES = new Set(["cached", "downloaded"]);
const FAILED_STATUSES = new Set(["failed", "invalid"]);
const DEFAULT_STREMTHRU_URL = "https://stremthrufortheweak.nhyira.dev";
const apiCache = new Map<string, { data: unknown; expiresAt: number }>();

export function getStremThruUrl(options: StremThruOptions = {}): string {
  return String(options.stremthruUrl || Deno.env.get("STREMTHRU_URL") || DEFAULT_STREMTHRU_URL).replace(/\/+$/, "");
}

function setCache(key: string, data: unknown, ttlMs: number): void {
  apiCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function getCache<T>(key: string): T | null {
  const item = apiCache.get(key);
  if (!item) return null;
  if (item.expiresAt <= Date.now()) {
    apiCache.delete(key);
    return null;
  }
  return item.data as T;
}

function buildHeaders(entry: DebridServiceConfig): Record<string, string> {
  return {
    "accept": "application/json",
    "content-type": "application/json",
    "X-StremThru-Store-Name": entry.service,
    "X-StremThru-Store-Authorization": `Bearer ${entry.apiKey}`,
    "User-Agent": "Filmwhisper/1.0",
  };
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const data = await response.json().catch(() => ({}));
  if (response.status >= 400) {
    const error = new Error(`StremThru request failed with status ${response.status}`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  return data;
}

function basename(path: string): string {
  return path.split("/").filter(Boolean).pop() || path || "Unknown";
}

export function normalizeStoreFile(file: Record<string, unknown> = {}): StremThruFile {
  const index = typeof file.index === "number" ? file.index : -1;
  const filePath = typeof file.path === "string" ? file.path : typeof file.name === "string" ? file.name : "Unknown";
  const link = typeof file.link === "string" ? file.link : "";
  return {
    id: index,
    index,
    name: typeof file.name === "string" ? file.name : basename(filePath),
    path: filePath,
    size: typeof file.size === "number" ? file.size : 0,
    url: link,
    ready: link.length > 0,
  };
}

export function mapTorzItem(item: Record<string, unknown> = {}): TorzItem {
  const status = String(item.status || "unknown").toLowerCase();
  const hash = String(item.hash || "").toLowerCase();
  const rawFiles = Array.isArray(item.files) ? item.files : [];
  return {
    hash,
    status,
    isCached: READY_STATUSES.has(status),
    isPending: PENDING_STATUSES.has(status),
    isFailed: FAILED_STATUSES.has(status),
    files: rawFiles.map((file) => normalizeStoreFile(file as Record<string, unknown>)),
  };
}

function serviceCacheKey(prefix: string, entry: DebridServiceConfig, extra: string): string {
  return `${prefix}:${entry.service}:${entry.apiKey.slice(0, 8)}:${extra}`;
}

export async function checkStoreTorz(
  hashes: string[],
  entry: DebridServiceConfig,
  options: StremThruOptions = {},
): Promise<Record<string, TorzItem>> {
  if (!hashes.length) return {};
  const useCache = options.cache !== false;
  const hashKey = [...hashes].sort().join(",");
  const cacheKey = serviceCacheKey("torz-check", entry, hashKey);
  const cached = useCache ? getCache<Record<string, TorzItem>>(cacheKey) : null;
  if (cached) return cached;

  const fetchImpl = options.fetchImpl || fetch;
  const results: Record<string, TorzItem> = {};
  const chunkSize = options.chunkSize || 500;

  try {
    for (let i = 0; i < hashes.length; i += chunkSize) {
      const chunk = hashes.slice(i, i + chunkSize);
      const url = `${getStremThruUrl(options)}/v0/store/torz/check?hash=${chunk.join(",")}`;
      const data = await readJsonResponse(await fetchImpl(url, {
        method: "GET",
        headers: buildHeaders(entry),
      })) as { data?: { items?: Record<string, unknown>[] } };

      for (const item of data.data?.items || []) {
        const mapped = mapTorzItem(item);
        if (mapped.hash) results[mapped.hash] = mapped;
      }
    }
    if (useCache) setCache(cacheKey, results, 60_000);
    return results;
  } catch (error) {
    console.error(`[StremThru ${entry.service} Check Error] ${error instanceof Error ? error.message : error}`);
    if (useCache) setCache(cacheKey, {}, 10_000);
    return {};
  }
}

export async function addStoreTorz(
  magnet: string,
  entry: DebridServiceConfig,
  options: StremThruOptions = {},
): Promise<TorzItem> {
  const fetchImpl = options.fetchImpl || fetch;
  const data = await readJsonResponse(await fetchImpl(`${getStremThruUrl(options)}/v0/store/torz`, {
    method: "POST",
    headers: buildHeaders(entry),
    body: JSON.stringify({ link: magnet }),
  })) as { data?: Record<string, unknown> };
  return mapTorzItem(data.data || {});
}

export async function generateStoreLink(
  link: string,
  entry: DebridServiceConfig,
  options: StremThruOptions = {},
): Promise<string> {
  const fetchImpl = options.fetchImpl || fetch;
  const data = await readJsonResponse(await fetchImpl(`${getStremThruUrl(options)}/v0/store/torz/link/generate`, {
    method: "POST",
    headers: buildHeaders(entry),
    body: JSON.stringify({ link }),
  })) as { data?: { link?: string } };
  return data.data?.link || "";
}

export async function getUserHash(entry: DebridServiceConfig): Promise<string> {
  const bytes = new TextEncoder().encode(`${entry.service}:${entry.apiKey}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
```

- [ ] **Step 4: Run tests and commit**

Run: `deno task test`

Expected: PASS for config and StremThru tests.

Commit:

```bash
git add src/lib/debrid/stremthru.ts tests/stremthru_test.ts
git commit -m "feat: add deno stremthru client"
```

## Task 3: Token Generation and Crypto Normalization

**Files:**
- Modify: `src/lib/crypto.ts`
- Modify: `src/handlers/api.ts`
- Create: `tests/token_config_test.ts`

- [ ] **Step 1: Add token config tests**

Create `tests/token_config_test.ts`:

```ts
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
```

- [ ] **Step 2: Run tests to verify failure**

Run: `deno task test`

Expected: FAIL because `buildConfigFromFormData` is not exported.

- [ ] **Step 3: Update crypto normalization**

In `src/lib/crypto.ts`, replace the current final config construction inside `decryptConfig` with:

```ts
const finalConfig = normalizeConfig(parsed);
return finalConfig as Config;
```

Add import:

```ts
import { normalizeConfig } from "./config.ts";
```

Keep the existing JWE decryption error handling unchanged.

- [ ] **Step 4: Implement form config builder**

In `src/handlers/api.ts`, add imports:

```ts
import { normalizeConfig } from "../lib/config.ts";
import { isSupportedService } from "../lib/debrid/services.ts";
import type { DebridServiceConfig, UserConfig } from "../types.ts";
```

Add this exported function above `handleGenerateTokenRequest`:

```ts
function getConfigDefault(manifest: Manifest, key: string, fallback: string): string {
    return manifest.config?.find((c: ManifestConfigType) => c.key === key)?.default || fallback;
}

function collectDebridServices(formData: FormData): DebridServiceConfig[] {
    const services: DebridServiceConfig[] = [];
    const singleService = formData.get("debridService")?.toString() || "";
    const singleApiKey = formData.get("debridApiKey")?.toString() || "";
    if (singleService || singleApiKey) {
        services.push({ service: singleService, apiKey: singleApiKey });
    }

    const indexes = new Set<number>();
    for (const key of formData.keys()) {
        const match = key.match(/^debridService_(\d+)$/);
        if (match) indexes.add(Number(match[1]));
    }

    [...indexes].sort((a, b) => a - b).forEach((index) => {
        services.push({
            service: formData.get(`debridService_${index}`)?.toString() || "",
            apiKey: formData.get(`debridApiKey_${index}`)?.toString() || "",
        });
    });

    return services;
}

export function buildConfigFromFormData(formData: FormData, manifest: Manifest): UserConfig {
    const rawConfig = {
        debridServices: collectDebridServices(formData),
        hideUncached: formData.get("hideUncached") === "on",
        bitmagnetTimeout: parseInt(formData.get("bitmagnetTimeout")?.toString() || getConfigDefault(manifest, "bitmagnetTimeout", "30"), 10),
        bitmagnetSortField: formData.get("bitmagnetSortField")?.toString() || getConfigDefault(manifest, "bitmagnetSortField", "Seeders"),
        bitmagnetSortDescending: formData.get("bitmagnetSortDescending") === "on",
        bitmagnetSearchLimit: parseInt(formData.get("bitmagnetSearchLimit")?.toString() || getConfigDefault(manifest, "bitmagnetSearchLimit", "30"), 10),
    };

    const config = normalizeConfig(rawConfig);
    const invalidService = rawConfig.debridServices.find((entry) => entry.service && !isSupportedService(entry.service));
    if (invalidService) {
        throw new Error(`Unsupported Debrid provider: ${invalidService.service}`);
    }
    if (config.hideUncached && config.debridServices.length === 0) {
        throw new Error("At least one Debrid provider is required when cached-only mode is enabled.");
    }

    return config;
}
```

Replace the `config` construction in `handleGenerateTokenRequest` with:

```ts
const config = buildConfigFromFormData(formData, manifest);
```

Remove the old Bitmagnet URL validation from `handleGenerateTokenRequest`.

- [ ] **Step 5: Run tests and commit**

Run: `deno task test`

Expected: PASS.

Commit:

```bash
git add src/lib/crypto.ts src/handlers/api.ts tests/token_config_test.ts
git commit -m "feat: normalize encrypted user config"
```

## Task 4: Configure Page and Manifest Config

**Files:**
- Modify: `src/main.ts`
- Modify: `src/handlers/configure.ts`

- [ ] **Step 1: Remove server-owned fields from manifest**

In `src/main.ts`, replace the `config` array with:

```ts
    config: [
        { key: 'hideUncached', type: 'checkbox', title: 'Display only cached debrid streams', required: false },
        { key: 'bitmagnetTimeout', type: 'number', title: 'Advanced: Bitmagnet Timeout (seconds)', default: '30', required: false },
        { key: 'bitmagnetSortField', type: 'select', title: 'Advanced: Bitmagnet Sort Field', default: 'Seeders', options: ['Seeders', 'Leechers', 'Size', 'PublishedAt', 'Relevance', 'Name'], required: false },
        { key: 'bitmagnetSortDescending', type: 'checkbox', title: 'Advanced: Sort Descending', default: 'checked', required: false },
        { key: 'bitmagnetSearchLimit', type: 'number', title: 'Advanced: Bitmagnet Search Limit (1-100)', default: '30', required: false },
    ],
```

Do not include `bitmagnetUrl`, `tmdbApiKey`, or `premiumizeApiKey`.

- [ ] **Step 2: Add provider row rendering in configure page**

In `src/handlers/configure.ts`, add:

```ts
import { listServices } from "../lib/debrid/services.ts";
```

Before building generic `formHtml`, create:

```ts
const existingDebridServices = existingConfig?.debridServices || [];
const services = listServices();
const providerRows = (existingDebridServices.length ? existingDebridServices : [{ service: services[0]?.id || "", apiKey: "" }])
    .map((entry, index) => renderProviderRow(index, entry.service, entry.apiKey))
    .join("");
```

Add helper functions near `escapeHtml`:

```ts
function renderProviderRow(index: number, selectedService: string, apiKey: string): string {
    const options = listServices().map((service) => {
        const selected = selectedService === service.id ? "selected" : "";
        return `<option value="${escapeHtml(service.id)}" ${selected}>${escapeHtml(service.name)}</option>`;
    }).join("\n");
    return `
        <div class="provider-row" data-provider-row>
            <label>Debrid Provider:</label>
            <select name="debridService_${index}">${options}</select>
            <label>API Key:</label>
            <input type="password" name="debridApiKey_${index}" value="${escapeHtml(apiKey)}" aria-label="Provider API Key">
            <button type="button" class="remove-provider-button" onclick="removeProviderRow(this)">Remove provider</button>
        </div>
    `;
}
```

Add this markup above `${formHtml}` in the form:

```html
        <div id="provider-list">
            ${providerRows}
        </div>
        <button type="button" onclick="addProviderRow()">Add Debrid Provider</button>
```

- [ ] **Step 3: Skip removed fields in generic renderer**

At the top of the `manifest.config?.forEach` callback in `serveConfigPage`, add:

```ts
        if (["bitmagnetUrl", "tmdbApiKey", "premiumizeApiKey"].includes(item.key)) {
            return;
        }
```

- [ ] **Step 4: Add provider row JavaScript**

Inside the `<script>` block before the submit handler, add:

```js
        const debridServices = ${JSON.stringify(listServices())};

        function providerOptions(selectedService) {
            return debridServices.map((service) => {
                const selected = service.id === selectedService ? 'selected' : '';
                return '<option value="' + service.id + '" ' + selected + '>' + service.name + '</option>';
            }).join('');
        }

        function nextProviderIndex() {
            return document.querySelectorAll('[data-provider-row]').length;
        }

        function addProviderRow() {
            const index = nextProviderIndex();
            const container = document.getElementById('provider-list');
            const wrapper = document.createElement('div');
            wrapper.className = 'provider-row';
            wrapper.setAttribute('data-provider-row', '');
            wrapper.innerHTML = '<label>Debrid Provider:</label>' +
                '<select name="debridService_' + index + '">' + providerOptions(debridServices[0]?.id || '') + '</select>' +
                '<label>API Key:</label>' +
                '<input type="password" name="debridApiKey_' + index + '" aria-label="Provider API Key">' +
                '<button type="button" class="remove-provider-button" onclick="removeProviderRow(this)">Remove provider</button>';
            container.appendChild(wrapper);
        }

        function removeProviderRow(button) {
            button.closest('[data-provider-row]').remove();
        }
```

Add CSS for `.provider-row`:

```css
        .provider-row {
            border: 1px solid rgba(126, 59, 255, 0.3);
            border-radius: 8px;
            padding: 12px;
            margin-bottom: 12px;
        }
```

- [ ] **Step 5: Run checks and commit**

Run: `deno task check`

Expected: PASS.

Run: `deno task test`

Expected: PASS.

Commit:

```bash
git add src/main.ts src/handlers/configure.ts
git commit -m "feat: configure stremthru providers"
```

## Task 5: Stream Builder and Strict Cached-Only Behavior

**Files:**
- Create: `src/lib/stream_builder.ts`
- Modify: `src/lib/stremio_helpers.ts`
- Create: `tests/stream_builder_test.ts`

- [ ] **Step 1: Add stream builder tests**

Create `tests/stream_builder_test.ts`:

```ts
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
```

- [ ] **Step 2: Run failing tests**

Run: `deno task test`

Expected: FAIL because `src/lib/stream_builder.ts` does not exist.

- [ ] **Step 3: Implement stream builder**

Create `src/lib/stream_builder.ts`:

```ts
import type { Stream } from "../deps.ts";
import type { TorrentInfo } from "./bitmagnet/functions.ts";
import type { ParsedId } from "./stremio_helpers.ts";
import type { DebridServiceConfig, UserConfig } from "../types.ts";
import { getService } from "./debrid/services.ts";
import { checkStoreTorz, generateStoreLink, type TorzItem, type StremThruFile } from "./debrid/stremthru.ts";
import { torrentUtils, type ParsedMagnetUri } from "./torrent.ts";
import { trackerSource } from "./trackers.ts";

export interface StreamBuilderDeps {
  getTrackers?: () => Promise<string[]>;
  checkStoreTorz?: typeof checkStoreTorz;
  generateStoreLink?: typeof generateStoreLink;
}

function selectStoreFile(files: StremThruFile[], parsedId: ParsedId): StremThruFile | null {
  if (!files.length) return null;
  const playable = files.filter((file) => file.ready && file.url);
  const candidates = playable.length ? playable : files;
  if (parsedId.searchType === "series" && parsedId.season !== undefined && parsedId.episode !== undefined) {
    const index = torrentUtils.findBestFileIndex(
      candidates.map((file) => ({ path: file.path || file.name, size: file.size, index: file.index })),
      parsedId.season,
      parsedId.episode,
    );
    const match = candidates.find((file) => file.index === index);
    if (match) return match;
    return null;
  }
  return [...candidates].sort((a, b) => b.size - a.size)[0] || null;
}

function streamDetails(torrent: TorrentInfo, serviceLabel?: string): string {
  return [
    `💾 ${torrentUtils.formatBytes(torrent.size || 0)}`,
    serviceLabel ? `⚡ ${serviceLabel}` : `👤 ${torrent.seeders}`,
    `📺 ${torrent.resolution || "N/A"}`,
    torrent.videoCodec ? `🎬 ${torrent.videoCodec}` : null,
    torrent.videoSource ? `💿 ${torrent.videoSource}` : null,
    torrent.languages.length > 0 ? `🗣️ ${torrent.languages.join(", ")}` : null,
  ].filter(Boolean).join(" | ");
}

async function createProviderStreams(
  torrents: TorrentInfo[],
  parsedId: ParsedId,
  config: UserConfig,
  deps: Required<Pick<StreamBuilderDeps, "checkStoreTorz" | "generateStoreLink">>,
): Promise<{ streams: Stream[]; cachedHashes: Set<string> }> {
  const streams: Stream[] = [];
  const cachedHashes = new Set<string>();
  const hashToTorrent = new Map<string, TorrentInfo>();

  for (const torrent of torrents) {
    const hash = torrentUtils.parseMagnetUri(torrent.magnetUrl)?.infoHash;
    if (hash) hashToTorrent.set(hash, torrent);
  }

  const hashes = [...hashToTorrent.keys()];
  for (const serviceEntry of config.debridServices) {
    const service = getService(serviceEntry.service);
    if (!service) continue;
    const availability = await deps.checkStoreTorz(hashes, serviceEntry);

    for (const [hash, item] of Object.entries(availability) as [string, TorzItem][]) {
      if (!item.isCached) continue;
      const torrent = hashToTorrent.get(hash);
      if (!torrent) continue;
      const file = selectStoreFile(item.files, parsedId);
      if (!file?.url) continue;
      const directLink = await deps.generateStoreLink(file.url, serviceEntry);
      if (!directLink) continue;

      cachedHashes.add(hash);
      streams.push({
        name: `[${service.shortName}+] FW Bitmagnet`,
        title: `${file.name || torrent.title}\n${streamDetails(torrent, service.name)}`,
        url: directLink,
        behaviorHints: { bingeGroup: `${service.id}-${hash}` },
      });
    }
  }

  return { streams, cachedHashes };
}

async function createFallbackStreams(
  torrents: TorrentInfo[],
  parsedId: ParsedId,
  cachedHashes: Set<string>,
  deps: Required<Pick<StreamBuilderDeps, "getTrackers">>,
): Promise<Stream[]> {
  const additionalTrackers = await deps.getTrackers();
  const fallbackStreams = torrents.map((torrent): Stream | null => {
    const parsedMagnet: ParsedMagnetUri | null = torrentUtils.parseMagnetUri(torrent.magnetUrl);
    const infoHash = parsedMagnet?.infoHash;
    if (infoHash && cachedHashes.has(infoHash)) return null;
    if (!torrent.title && !infoHash) return null;

    const fileIndex = torrentUtils.findBestFileIndex(torrent.files, parsedId.season, parsedId.episode);
    const stream: Stream = {
      name: "[TORRENT] FW Bitmagnet",
      title: `${torrent.title || infoHash}\n${streamDetails(torrent)}`,
    };

    if (infoHash) stream.infoHash = infoHash;
    if (fileIndex !== undefined) stream.fileIdx = fileIndex;

    const existingTrackers = parsedMagnet?.sources.map((source) => `tracker:${source}`) || [];
    const fetchedTrackers = additionalTrackers.map((tracker) => `tracker:${tracker}`);
    const allTrackers = [...new Set([...existingTrackers, ...fetchedTrackers])];
    if (allTrackers.length) stream.sources = allTrackers;

    return stream;
  }).filter((stream): stream is Stream => stream !== null);

  return [...new Map(fallbackStreams.map((stream) => [stream.infoHash || stream.title, stream])).values()];
}

export async function createStreamsFromTorrentsWithProviders(
  searchResults: TorrentInfo[],
  parsedId: ParsedId,
  _tmdbTitle: string | undefined,
  config: UserConfig,
  deps: StreamBuilderDeps = {},
): Promise<Stream[]> {
  const providerDeps = {
    checkStoreTorz: deps.checkStoreTorz || checkStoreTorz,
    generateStoreLink: deps.generateStoreLink || generateStoreLink,
  };
  const fallbackDeps = {
    getTrackers: deps.getTrackers || (() => trackerSource.getTrackers()),
  };

  const { streams: providerStreams, cachedHashes } = await createProviderStreams(searchResults, parsedId, config, providerDeps);
  if (config.hideUncached) return providerStreams;

  const fallbackStreams = await createFallbackStreams(searchResults, parsedId, cachedHashes, fallbackDeps);
  return [...providerStreams, ...fallbackStreams].filter((stream) => {
    if (stream.url) return true;
    return stream.name === "[TORRENT] FW Bitmagnet" && !!stream.infoHash && !!stream.title;
  });
}
```

- [ ] **Step 4: Refactor stremio helpers to use stream builder**

In `src/lib/stremio_helpers.ts`, remove:

```ts
import { trackerSource } from './trackers.ts'; 
import { premiumizeApi, type PremiumizeCacheStatus } from './premiumize/premiumize.ts'; 
```

Add:

```ts
import { createStreamsFromTorrentsWithProviders } from "./stream_builder.ts";
```

Delete the `processPremiumizeCandidate` function and replace the body of `createStreamsFromTorrents` with:

```ts
export async function createStreamsFromTorrents(
    searchResults: TorrentInfo[],
    parsedId: ParsedId,
    tmdbTitle: string | undefined,
    config: Config 
): Promise<Stream[]> {
    return createStreamsFromTorrentsWithProviders(searchResults, parsedId, tmdbTitle, config);
}
```

- [ ] **Step 5: Run tests and commit**

Run: `deno task test`

Expected: PASS.

Run: `deno task check`

Expected: PASS.

Commit:

```bash
git add src/lib/stream_builder.ts src/lib/stremio_helpers.ts tests/stream_builder_test.ts
git commit -m "feat: build streams from stremthru providers"
```

## Task 6: Runtime Env Injection and Stream Cache Key

**Files:**
- Modify: `src/handlers/stream.ts`
- Create: `tests/runtime_config_test.ts`

- [ ] **Step 1: Add runtime env tests**

Create `tests/runtime_config_test.ts`:

```ts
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
```

- [ ] **Step 2: Run failing tests**

Run: `deno task test`

Expected: FAIL because helpers are not exported.

- [ ] **Step 3: Implement runtime env injection and cache key**

In `src/handlers/stream.ts`, add imports:

```ts
import type { ParsedId } from "../lib/stremio_helpers.ts";
import type { RuntimeConfig, UserConfig } from "../types.ts";
import { getUserHash } from "../lib/debrid/stremthru.ts";
import { injectRuntimeEnvConfig } from "../lib/config.ts";
```

Add exported helpers:

```ts
export function getRuntimeConfigOrResponse(userConfig: UserConfig): RuntimeConfig | Response {
    const runtimeConfig = injectRuntimeEnvConfig(userConfig);
    if (!runtimeConfig.bitmagnetUrl) {
        return new Response("Server configuration error: BITMAGNET_URL is required.", { status: 500 });
    }
    return runtimeConfig;
}

export async function buildStreamCacheKey(parsedId: ParsedId, config: UserConfig): Promise<string[]> {
    const providerHashes = await Promise.all(config.debridServices.map((entry) => getUserHash(entry)));
    return [
        CACHE_PREFIX_STREAM + parsedId.imdbId,
        String(parsedId.season === undefined ? "nosn" : parsedId.season),
        String(parsedId.episode === undefined ? "noep" : parsedId.episode),
        config.hideUncached ? "cached" : "all",
        providerHashes.join(",") || "nop",
    ].map(String);
}
```

In `handleStreamRequest`, replace the old Bitmagnet env override block with:

```ts
    const runtimeConfig = getRuntimeConfigOrResponse(config);
    if (runtimeConfig instanceof Response) {
        return runtimeConfig;
    }
```

Replace `fetchAndSearchTorrents(parsedId, config)` with `fetchAndSearchTorrents(parsedId, runtimeConfig)`.

Replace `createStreamsFromTorrents(searchResult.torrents, parsedId, searchResult.title, config)` with `createStreamsFromTorrents(searchResult.torrents, parsedId, searchResult.title, runtimeConfig)`.

Replace cache key construction with:

```ts
    const cacheKey = await buildStreamCacheKey(parsedId, runtimeConfig);
```

- [ ] **Step 4: Run tests and commit**

Run: `deno task test`

Expected: PASS.

Run: `deno task check`

Expected: PASS.

Commit:

```bash
git add src/handlers/stream.ts tests/runtime_config_test.ts
git commit -m "feat: inject runtime stream configuration"
```

## Task 7: Documentation and Cleanup

**Files:**
- Modify: `README.md`
- Modify: `.env.example`
- Delete if unused: `src/lib/premiumize/premiumize.ts`
- Delete if unused: `src/lib/premiumize/premiumize_cachestatus.ts`
- Delete if unused: `src/lib/premiumize/premiumize_directdl.ts`

- [ ] **Step 1: Remove unused Premiumize files if no imports remain**

Run: `rg -n "premiumizeApi|premiumizeApiKey|lib/premiumize|Premiumize" src tests`

Expected after previous tasks: only README/spec references or no source imports.

If no source imports remain, delete:

```bash
rm -r src/lib/premiumize
```

- [ ] **Step 2: Update `.env.example`**

Replace `.env.example` with:

```env
ADDON_SECRET_KEY="a-big-long-string-no-one-knows-longernow"

# Required. Internal or external Bitmagnet base URL.
BITMAGNET_URL=http://bitmagnet:3333

# Optional. Enables title/year lookup before searching Bitmagnet.
# TMDB_API_KEY=

# Optional. Defaults to the public StremThru instance used by this addon.
# STREMTHRU_URL=https://stremthrufortheweak.nhyira.dev

# Optional. Default port is 7000.
# PORT=7000
```

- [ ] **Step 3: Update README**

Update README summary and requirements:

```md
This project provides a Stremio addon that searches a Bitmagnet instance for torrents and uses StremThru-backed debrid providers for cached direct streams. It can optionally expose torrent/P2P fallback streams when cached-only mode is disabled.
```

Update configuration bullets:

```md
Server environment:
- `ADDON_SECRET_KEY`: required, encrypts user config.
- `BITMAGNET_URL`: required, Bitmagnet base URL.
- `TMDB_API_KEY`: optional, improves metadata matching.
- `STREMTHRU_URL`: optional, overrides the default StremThru base URL.

User configuration:
- Add one or more Debrid providers on `/configure`.
- Enable "Display only cached debrid streams" to hide torrent/P2P fallback streams.
- Advanced Bitmagnet timeout/sort/search-limit controls remain in the encrypted user config.
```

Replace mentions of Premiumize-only behavior with StremThru/debrid provider wording.

- [ ] **Step 4: Final verification**

Run:

```bash
deno task test
deno task check
docker build -t filmwhisper-stremthru-test .
```

Expected: all pass.

- [ ] **Step 5: Commit docs and cleanup**

Commit:

```bash
git add README.md .env.example src/lib/premiumize
git commit -m "docs: document stremthru filmwhisper configuration"
```

If `src/lib/premiumize` was already removed and has no path to add, use:

```bash
git add README.md .env.example
git commit -m "docs: document stremthru filmwhisper configuration"
```

- [ ] **Step 6: Final status**

Run: `git status --short`

Expected: clean worktree.
