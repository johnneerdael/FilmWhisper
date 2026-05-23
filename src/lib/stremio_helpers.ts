import { type Stream } from '../deps.ts';
import { bitmagnetFunctions, type TorrentInfo } from './bitmagnet/functions.ts'; 
import { tmdbApi } from './tmdb/api.ts';
import { createStreamsFromTorrentsWithProviders } from "./stream_builder.ts";
import { type Config } from "../types.ts";

export interface ParsedId {
    imdbId: string;
    season?: number;
    episode?: number;
    searchType: 'movie' | 'series';
}

export interface SearchResult {
    torrents: TorrentInfo[];
    title?: string;
}

export function parseStremioId(args: { type: string; id: string }): ParsedId | null {
    let imdbId = args.id;
    let season: number | undefined;
    let episode: number | undefined;

    const searchType = args.type === 'movie' ? 'movie' : args.type === 'series' ? 'series' : null;
    if (!searchType) {
        console.log(`Unsupported type: ${args.type}`);
        return null;
    }

    if (searchType === 'series' && args.id.includes(':')) {
        const parts = args.id.split(':');
        if (parts.length === 3 && parts[0].startsWith('tt')) {
            imdbId = parts[0];
            season = parseInt(parts[1], 10);
            episode = parseInt(parts[2], 10);
            if (isNaN(season) || isNaN(episode)) {
                console.log("Could not parse season/episode from series ID:", args.id);
                return null;
            }
        } else {
            console.log("Invalid series ID format:", args.id);
            return null;
        }
    } else if (!args.id.startsWith('tt')) {
        console.log("Invalid ID format:", args.id);
        return null;
    }

    return { imdbId, season, episode, searchType };
}

export async function fetchAndSearchTorrents(
    parsedId: ParsedId,
    config: Config 
): Promise<SearchResult | null> {
    const { imdbId, season, episode, searchType } = parsedId;
    let searchQuery = imdbId;
    let title: string | undefined;
    let year: number | undefined;

    if (config.tmdbApiKey) { 
        const tmdbDetails = await tmdbApi.getTmdbDetails(imdbId, config.tmdbApiKey, searchType);
        if (tmdbDetails) {
            title = tmdbDetails.title;
            year = tmdbDetails.year;
            const baseQuery = `${title}${year ? ` ${year}` : ''}`;
            if (searchType === 'series' && season !== undefined && episode !== undefined) {
                const seasonPad = String(season).padStart(2, '0');
                const episodePad = String(episode).padStart(2, '0');
                searchQuery = `${baseQuery} ${season && episode ? `S${seasonPad}E${episodePad}` : ""}`;
                console.log(`Using specific series episode for search: "${searchQuery}"`);
            } else {
                searchQuery = baseQuery;
                console.log(`Using TMDB title/year for search: "${searchQuery}"`);
            }
        } else {
            console.warn(`Could not fetch TMDB details for ${imdbId}, falling back to searching by ID.`);
        }
    } else {
        console.warn("TMDB_API_KEY not set, falling back to searching by ID.");
    }

    console.log(`Searching Bitmagnet for ${searchType} with query: "${searchQuery}"`);

    let searchResults = await bitmagnetFunctions.bitmagnetSearch(searchQuery, searchType, config);
    console.log(`Found ${searchResults.length} potential streams from Bitmagnet for query: "${searchQuery}"`);

    if (searchResults.length === 0 && searchType === 'series' && season !== undefined && title) {
        const seasonPad = String(season).padStart(2, '0');
        const seasonQuery = `${title} ${year ? ` ${year}` : ''} S${seasonPad}`;
        console.log(`Specific episode query yielded no results. Falling back to season search: "${seasonQuery}"`);
        searchResults = await bitmagnetFunctions.bitmagnetSearch(seasonQuery, searchType, config);
        console.log(`Found ${searchResults.length} potential streams from Bitmagnet for season query: "${seasonQuery}"`);
    }

    if (!searchResults || searchResults.length === 0) {
        console.log(`No streams found for ${searchType} ${imdbId} after fallback.`);
        return null;
    }

    return { torrents: searchResults, title };
}

export async function createStreamsFromTorrents(
    searchResults: TorrentInfo[],
    parsedId: ParsedId,
    tmdbTitle: string | undefined,
    config: Config 
): Promise<Stream[]> {
    return createStreamsFromTorrentsWithProviders(searchResults, parsedId, tmdbTitle, config);
}
