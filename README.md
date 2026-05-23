# FilmWhisper: Bitmagnet Stremio Addon

This project provides a Stremio addon that searches a Bitmagnet instance for torrents and uses StremThru-backed debrid providers for cached direct streams. It can optionally expose torrent/P2P fallback streams when cached-only mode is disabled.

**Note:** As indicated in the compose files, this is primarily intended for local/personal use.

## Features

* Integrates with Stremio to provide streaming sources.
* Queries a Bitmagnet instance for relevant movie and series torrents.
* Optionally uses TMDB API to improve title/year matching before searching Bitmagnet.
* Checks cache availability through StremThru for RealDebrid, TorBox, AllDebrid, Premiumize, Debrid-Link, Debrider, EasyDebrid, Offcloud, and PikPak.
* Supports strict cached-only mode that hides uncached debrid results and torrent/P2P fallback streams.

## Requirements

* Docker and Docker Compose, or Deno for direct development.
* A running Bitmagnet instance accessible from this addon.
* One or more supported debrid provider API keys for cached direct streams.
* Optional TMDB API key for better metadata matching.

## Configuration

This is a breaking configuration change from the old Premiumize-only model. Existing install links should be regenerated from `/configure`.

Server environment:

* `ADDON_SECRET_KEY`: required, encrypts user config.
* `BITMAGNET_URL`: required, Bitmagnet base URL.
* `TMDB_API_KEY`: optional, improves metadata matching.
* `STREMTHRU_URL`: optional, overrides the default StremThru base URL.
* `PORT`: optional, defaults to `7000`.

User configuration:

* Add one or more Debrid providers on `/configure`.
* Enable "Display only cached debrid streams" to hide torrent/P2P fallback streams.
* Advanced Bitmagnet timeout, sort, and search-limit controls remain in the encrypted user config.

Create a `.env` file by copying `.env.example`:

```bash
cp .env.example .env
```

## How to Run

Using Docker with the bundled Bitmagnet/PostgreSQL stack:

```bash
docker compose up -d
```

Using Docker for development:

```bash
docker compose -f DEVELOPMENT-docker-compose.yml up --build -d
```

Using Deno directly:

```bash
deno task dev
```

## Usage in Stremio

1. Ensure the addon server is running with `ADDON_SECRET_KEY` and `BITMAGNET_URL` set.
2. Open `/configure`, add debrid providers, choose cached-only behavior, and generate the installation link.
3. Click the generated Stremio link or paste the web manifest URL into Stremio.

The addon will list cached StremThru direct streams where available and, unless cached-only mode is enabled, torrent/P2P fallback streams from Bitmagnet.
