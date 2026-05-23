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
