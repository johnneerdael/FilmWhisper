import type { Stream } from "../deps.ts";
import type { TorrentInfo } from "./bitmagnet/functions.ts";
import type { ParsedId } from "./stremio_helpers.ts";
import type { DebridServiceConfig, UserConfig } from "../types.ts";
import { getService } from "./debrid/services.ts";
import { checkStoreTorz, generateStoreLink, type StremThruFile, type TorzItem } from "./debrid/stremthru.ts";
import { torrentUtils, type ParsedMagnetUri } from "./torrent.ts";
import { trackerSource } from "./trackers.ts";

type TorrentStream = Stream & { sources?: string[] };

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
        behaviorHints: { group: `${service.id}-${hash}` },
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
    const stream: TorrentStream = {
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
