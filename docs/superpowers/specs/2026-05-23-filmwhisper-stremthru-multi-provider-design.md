# Filmwhisper StremThru Multi-Provider Design

## Context

Filmwhisper is a Deno-based Stremio addon that searches Bitmagnet for movie and series torrents. It currently supports Premiumize through native Premiumize cache-check and direct-download APIs, then falls back to plain torrent/P2P streams for results that do not become Premiumize direct links.

The target architecture should match the Jackettio StremThru model adapted to Deno: StremThru becomes the only debrid boundary, user credentials are stored in encrypted manifest config as a `debridServices` array, and cached-only behavior is enforced consistently across all output streams.

## Goals

- Replace Premiumize-specific debrid code with a generic StremThru-backed provider layer.
- Support multiple configured debrid services in one Filmwhisper install.
- Support RealDebrid, TorBox, AllDebrid, Premiumize, Debrid-Link, Debrider, EasyDebrid, Offcloud, and PikPak.
- Keep Filmwhisper's current Bitmagnet search, TMDB title lookup, torrent/P2P fallback stream generation, tracker enrichment, and episode file selection where they still apply.
- Add strict `hideUncached` behavior: when enabled, emit only StremThru-confirmed cached provider streams and no torrent/P2P fallback streams.
- Move `BITMAGNET_URL` and `TMDB_API_KEY` to environment variables only, with no configure-page fields and no encrypted user-token storage.

## Non-Goals

- Preserve `premiumizeApiKey` as a supported user config key.
- Keep native Premiumize cache or direct-DL API calls active.
- Add provider-specific debrid APIs outside StremThru.
- Change Bitmagnet's GraphQL search semantics beyond reading server-owned URL from the environment.
- Remove torrent/P2P fallback streams when `hideUncached` is false.

## Supported Service Registry

Create a Deno/TypeScript registry for service IDs, display names, short labels, and API key help URLs.

| Service ID | Short Label | Display Name |
| --- | --- | --- |
| `realdebrid` | `RD` | RealDebrid |
| `torbox` | `TB` | TorBox |
| `alldebrid` | `AD` | AllDebrid |
| `premiumize` | `PM` | Premiumize |
| `debridlink` | `DL` | Debrid-Link |
| `debrider` | `DB` | Debrider |
| `easydebrid` | `ED` | EasyDebrid |
| `offcloud` | `OC` | Offcloud |
| `pikpak` | `PP` | PikPak |

The registry should be shared by backend config normalization, the configure page, and stream labeling.

## Configuration Model

User-owned encrypted config should include:

```json
{
  "debridServices": [
    { "service": "realdebrid", "apiKey": "..." },
    { "service": "premiumize", "apiKey": "..." }
  ],
  "hideUncached": true,
  "bitmagnetTimeout": 30,
  "bitmagnetSortField": "Seeders",
  "bitmagnetSortDescending": true,
  "bitmagnetSearchLimit": 30
}
```

Config normalization should:

- Drop malformed `debridServices` entries.
- Drop unsupported service names.
- Trim empty API keys.
- Preserve multiple entries for the same service because they may be distinct accounts.
- Ignore legacy `premiumizeApiKey`.
- Default `hideUncached` to `false`.
- Preserve existing advanced Bitmagnet tuning fields.

Server-owned runtime config should come from environment variables:

- `BITMAGNET_URL`: required to search Bitmagnet.
- `TMDB_API_KEY`: optional, used for title/year lookup.
- `STREMTHRU_URL`: optional, defaults to the same public StremThru URL used by Jackettio.

The configure page and generated encrypted token must not expose or store `BITMAGNET_URL` or `TMDB_API_KEY`.

## StremThru Provider Layer

Create a Deno StremThru module that owns all debrid API calls:

- `checkStoreTorz(hashes, serviceEntry, options)` calls `GET /v0/store/torz/check`.
- `addStoreTorz(magnet, serviceEntry, options)` calls `POST /v0/store/torz`.
- `generateStoreLink(link, serviceEntry, options)` calls `POST /v0/store/torz/link/generate`.
- `checkStoreUser(serviceEntry, options)` can validate credentials or provide diagnostics if needed.

Each request sets:

- `X-StremThru-Store-Name: <service>`
- `X-StremThru-Store-Authorization: Bearer <apiKey>`
- `User-Agent: Filmwhisper/<version>`

The provider layer should map StremThru files to a small internal file shape:

```ts
{
  id: number;
  index: number;
  name: string;
  path: string;
  size: number;
  url: string;
  ready: boolean;
}
```

It should handle request failures per provider and return empty cache results for temporary failures so one provider does not suppress other providers or torrent fallback.

## Stream Flow

`handleStreamRequest` should decrypt user config, then inject server-owned env config before searching:

- `config.bitmagnetUrl = Deno.env.get("BITMAGNET_URL")`.
- `config.tmdbApiKey = Deno.env.get("TMDB_API_KEY")`.

If `BITMAGNET_URL` is missing, return a server configuration error before searching.

`createStreamsFromTorrents` should:

1. Parse info hashes from Bitmagnet magnet URLs.
2. Check StremThru cache availability for each configured debrid service.
3. For cached hits, select the best file:
   - For movies, prefer the largest playable file.
   - For series, prefer files matching `SxxEyy` or common alternate episode patterns.
4. Generate direct provider links through StremThru.
5. Emit cached provider streams using compact labels such as `[RD+] FW Bitmagnet`.
6. Deduplicate provider streams by provider entry and info hash.
7. Emit existing torrent/P2P fallback streams only when `hideUncached` is false.

When `hideUncached` is true, the final stream list should contain only direct provider streams that came from StremThru cached hits. It should not contain streams with only `infoHash`, `fileIdx`, or tracker `sources`.

## Configure Page

Remove fields for:

- Bitmagnet URL.
- TMDB API key.
- Premiumize API key.

Add fields for:

- Repeatable debrid provider rows: service selector, API key input, remove button.
- Add provider button.
- `hideUncached` checkbox.

Keep these existing advanced Bitmagnet tuning controls as user-owned encrypted config:

- Bitmagnet timeout.
- Bitmagnet sort field.
- Sort descending.
- Bitmagnet search limit.

Token generation should parse repeated provider rows into `debridServices[]`, validate at least one supported provider if `hideUncached` is true, and reject unsupported provider IDs. If `hideUncached` is false, zero providers remains valid because torrent/P2P fallback streams can still work.

## Manifest Behavior

The manifest should no longer expose Bitmagnet URL or TMDB API fields in `manifest.config`.

Configured manifests may keep the base name `FilmWhisper: Bitmagnet`; adding provider labels is optional because Filmwhisper's manifest route currently does not decrypt config for manifest naming. If manifest naming is changed, use concise labels such as `RD+PM`.

## Error Handling

- Missing `ADDON_SECRET_KEY`: keep existing configure-page and startup behavior.
- Missing `BITMAGNET_URL`: stream requests should return a clear server configuration error.
- Missing `TMDB_API_KEY`: keep current fallback to IMDb ID search.
- Invalid provider key or StremThru provider failure: skip that provider's cached streams and continue with other providers.
- Direct link generation failure for a cached item: skip that provider stream; if `hideUncached` is false, the torrent fallback stream may still appear.
- `hideUncached` true with no cached provider hits: return an empty stream list.

## Testing

Add Deno tests for:

- Service registry contains the expected StremThru provider set.
- Config normalization drops malformed debrid entries and ignores `premiumizeApiKey`.
- Token generation excludes `BITMAGNET_URL` and `TMDB_API_KEY`.
- Env injection supplies Bitmagnet URL and TMDB API key at stream time.
- StremThru check response mapping.
- Multi-provider stream expansion emits separate cached streams per service.
- `hideUncached` true suppresses torrent/P2P fallback streams.
- `hideUncached` false preserves torrent/P2P fallback streams.

Verification commands should include:

```bash
deno test --unstable-kv --allow-env --allow-read --allow-write --allow-net
deno check src/main.ts
docker build -t filmwhisper-stremthru-test .
```

## Implementation Notes

- Prefer new Deno modules under `src/lib/debrid/` for StremThru code rather than adapting the old `src/lib/premiumize/` files.
- Keep Bitmagnet search and torrent fallback code in `src/lib/stremio_helpers.ts`, but extract helper functions if the file becomes hard to reason about.
- Remove native Premiumize imports from stream generation after StremThru is in place.
- Update `README.md` and `.env.example` to document `BITMAGNET_URL`, optional `TMDB_API_KEY`, optional `STREMTHRU_URL`, `debridServices[]`, and strict cached-only behavior.
