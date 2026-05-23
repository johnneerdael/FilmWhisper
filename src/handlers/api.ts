import type { Manifest } from '../deps.ts';
import type { DebridServiceConfig, UserConfig } from '../types.ts';
import { encryptConfig, isKeyInitialized } from '../lib/crypto.ts';
import { normalizeConfig } from "../lib/config.ts";
import { isSupportedService } from "../lib/debrid/services.ts";

function getConfigDefault(manifest: Manifest, key: string, fallback: string): string {
    return manifest.config?.find((configItem) => configItem.key === key)?.default || fallback;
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

export async function handleGenerateTokenRequest(request: Request, manifest: Manifest): Promise<Response> {
    if (!isKeyInitialized()) {
        return new Response('Server configuration error: Key not initialized.', { status: 500 });
    }
    try {
        const formData = await request.formData();
        const config = buildConfigFromFormData(formData, manifest);

        const jweToken = await encryptConfig(config);
        console.log(`Generated JWE token for ${config.debridServices.length} configured debrid provider(s).`);
        return new Response(JSON.stringify({ token: jweToken }), { headers: { 'Content-Type': 'application/json' } });

    } catch (error) {
        console.error("Error processing token generation request:", error);
        return new Response(`Internal Server Error: ${error instanceof Error ? error.message : error}`, { status: 500 });
    }
}
