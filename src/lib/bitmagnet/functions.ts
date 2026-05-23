import { Config } from "../../types.ts";

/* =========================
   Types
   ========================= */

export interface TorrentInfo {
  title: string;
  magnetUrl?: string;
  size?: number;
  resolution: string; // e.g. "1080p"
  seeders: number;
  peers: number; // leechers
  videoCodec?: string | null;
  videoSource?: string | null;
  languages: string[];
  files?: { path: string; size: number; index: number }[];
}

export interface GraphQLTorrentItem {
  title: string;
  torrent?: {
    magnetUri?: string;
    size?: number;
    seeders?: number;
    leechers?: number;
    files?: { path: string; size: number; index: number; __typename?: string }[];
  } | null;
  videoResolution?: string | null; // API returns "V1080p" etc.
  videoCodec?: string | null;
  videoSource?: string | null;
  languages?: { name: string; __typename?: string }[] | null;
}

export interface GraphQLSearchResponse {
  data?: {
    torrentContent?: {
      search?: {
        totalCount?: number;
        hasNextPage?: boolean;
        items?: GraphQLTorrentItem[];
      } | null;
    } | null;
  };
  errors?: { message: string }[];
}

export interface GraphQLContentAggregation {
  value: string;
  label: string;
  count?: number;
}

export interface GraphQLCountResponse {
  data?: {
    torrentContent?: {
      search?: {
        aggregations?: {
          contentType?: GraphQLContentAggregation[];
        } | null;
      } | null;
    } | null;
  };
  errors?: { message: string }[];
}

export interface ContentCount {
  label: string;
  count: number;
}
export type ContentCounts = Record<string, ContentCount>;

export type OrderField =
  | "relevance"
  | "published_at"
  | "updated_at"
  | "size"
  | "files_count"
  | "seeders"
  | "leechers"
  | "name"
  | "info_hash";

// Accept a few human/old aliases and normalize to the API’s exact strings.
const ORDER_FIELD_MAP: Record<string, OrderField> = {
  relevance: "relevance",
  "published_at": "published_at",
  published: "published_at",
  "updated_at": "updated_at",
  updated: "updated_at",
  size: "size",
  files: "files_count",
  "files_count": "files_count",
  seeders: "seeders",
  leechers: "leechers",
  name: "name",
  "info_hash": "info_hash",
  infohash: "info_hash",
};

const CONTENT_TYPE_MAP: Record<"movie" | "series", "movie" | "tv_show"> = {
  movie: "movie",
  series: "tv_show",
};

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);

  const timeoutErr = new Promise<never>((_, reject) =>
    setTimeout(
      () => reject(new Error(`Promise timed out after ${ms} ms`)),
      ms,
    )
  );
  return Promise.race([promise, timeoutErr]).finally(() => clearTimeout(timer));
};

const cleanResolution = (v?: string | null): string =>
  v?.replace(/^V/, "") ?? "Unknown";

const collectErrors = (errors?: { message: string }[]) =>
  errors && errors.length ? errors.map(e => e.message).join(", ") : null;

export const parseGraphQLResults = (res: GraphQLSearchResponse): TorrentInfo[] => {
  const items = res?.data?.torrentContent?.search?.items ?? [];
  return items
    .filter((it): it is GraphQLTorrentItem & { torrent: NonNullable<GraphQLTorrentItem["torrent"]> } => !!it.torrent)
    .filter(it => (it.torrent!.seeders ?? 0) > 0)
    .map(it => {
      const t = it.torrent!;
      return {
        title: it.title,
        magnetUrl: t.magnetUri,
        size: t.size,
        resolution: cleanResolution(it.videoResolution),
        seeders: t.seeders ?? 0,
        peers: t.leechers ?? 0,
        videoCodec: it.videoCodec ?? null,
        videoSource: it.videoSource ?? null,
        languages: it.languages?.map(l => l.name).filter(Boolean) ?? [],
        files: t.files?.map(f => ({ path: f.path, size: f.size, index: f.index })),
      };
    });
};

export const parseContentCounts = (res: GraphQLCountResponse): ContentCounts => {
  const aggs = res?.data?.torrentContent?.search?.aggregations?.contentType ?? [];
  const out: ContentCounts = {};
  for (const a of aggs) {
    if (!a?.value) continue;
    out[a.value] = { label: a.label ?? "Unknown", count: a.count ?? 0 };
  }
  return out;
};

const SEARCH_QUERY = `
  query TorrentContentSearch($input: TorrentContentSearchQueryInput!) {
    torrentContent {
      search(input: $input) {
        totalCount
        hasNextPage
        items {
          title
          videoResolution
          videoCodec
          videoSource
          languages { name }
          torrent {
            magnetUri
            size
            seeders
            leechers
            files { path size index }
          }
        }
      }
    }
  }
`;

const CONTENT_COUNTS_QUERY = `
  query GetContentCounts {
    torrentContent {
      search(input: { limit: 0, facets: { contentType: { aggregate: true } } }) {
        aggregations {
          contentType { value label count }
        }
      }
    }
  }
`;


function normalizeOrderField(input: unknown, fallback: OrderField = "seeders"): OrderField {
  if (typeof input !== "string") return fallback;
  const key = input.trim().toLowerCase().replace(/\s+/g, "_");
  return ORDER_FIELD_MAP[key] ?? fallback;
}

async function _bitmagnetSearch(
  queryString: string,
  type: "movie" | "series",
  config: Config,
): Promise<TorrentInfo[]> {
  const baseUrl = config.bitmagnetUrl;
  if (!baseUrl) throw new Error("Bitmagnet URL is not set in configuration.");

  const contentType = CONTENT_TYPE_MAP[type];
  if (!contentType) throw new Error('Invalid type. Must be "movie" or "series".');

  const sortField = normalizeOrderField(config.bitmagnetSortField, "seeders");
  const sortDescending = Boolean(config.bitmagnetSortDescending ?? true);
  const searchLimit = Number.isFinite(config.bitmagnetSearchLimit)
    ? Number(config.bitmagnetSearchLimit)
    : 20;

  const variables = {
    input: {
      queryString,
      limit: searchLimit,
      offset: 0,
      cached: true,
      facets: { contentType: { filter: [contentType] } },
      orderBy: [{ field: sortField, descending: sortDescending }],
    },
  };

  const requestOptions: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "application/json" },
    body: JSON.stringify({ query: SEARCH_QUERY, variables }),
  };

  const timeoutMs = Math.max(1, (config.bitmagnetTimeout ?? 10) * 1000);

  try {
    const res = await withTimeout(fetch(`${baseUrl}/graphql`, requestOptions), timeoutMs);

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`GraphQL HTTP ${res.status}: ${text || res.statusText}`);
    }

    const json: GraphQLSearchResponse = await res.json();
    const err = collectErrors(json.errors);
    if (err) throw new Error(`GraphQL query errors: ${err}`);

    return parseGraphQLResults(json);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/timed out|aborted/i.test(msg)) {
      throw new Error(`Bitmagnet GraphQL request timed out: ${msg}`);
    }
    throw new Error(`Failed to search Bitmagnet GraphQL API: ${msg}`);
  }
}

async function _getContentCounts(): Promise<ContentCounts> {
  const baseUrl = Deno.env.get("BITMAGNET_URL");
  if (!baseUrl) throw new Error("BITMAGNET_URL is not set in environment variables.");

  const requestOptions: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "application/json" },
    body: JSON.stringify({ query: CONTENT_COUNTS_QUERY }),
  };

  const res = await fetch(`${baseUrl}/graphql`, requestOptions);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GraphQL HTTP ${res.status}: ${text || res.statusText}`);
  }

  const json: GraphQLCountResponse = await res.json();
  const err = collectErrors(json.errors);
  if (err) throw new Error(`GraphQL query errors: ${err}`);

  return parseContentCounts(json);
}

export const bitmagnetFunctions = {
  bitmagnetSearch: _bitmagnetSearch,
  getContentCounts: _getContentCounts,
};
