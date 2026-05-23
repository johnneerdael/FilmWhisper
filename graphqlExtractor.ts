#!/usr/bin/env -S deno run --allow-net --allow-write

/**
 * Deno GraphQL schema extractor.
 *
 * Usage:
 *   deno run -A graphqlExtractor.ts <endpoint>
 *   deno run -A graphqlExtractor.ts <endpoint> --header "Authorization: Bearer XXX" --out schema.graphql --json schema.json
 *
 * Env:
 *   GRAPHQL_ENDPOINT  (optional) endpoint if not passed as arg
 *   GRAPHQL_TOKEN     (optional) adds Authorization: Bearer <token>
 */

import {
  buildClientSchema,
  getIntrospectionQuery,
  printSchema,
} from "npm:graphql@16.9.0";

// ---- tiny CLI parser ----
type CLIOpts = {
  endpoint?: string;
  outPath: string;
  jsonPath?: string;
  headers: Record<string, string>;
};

function parseArgs(args: string[]): CLIOpts {
  const opts: CLIOpts = {
    endpoint: undefined,
    outPath: "schema.graphql",
    jsonPath: undefined,
    headers: { "content-type": "application/json" },
  };

  // Pull endpoint either as first non-flag or from env
  const nonFlags = args.filter((a) => !a.startsWith("--"));
  if (nonFlags[0]) opts.endpoint = nonFlags[0];
  if (!opts.endpoint) opts.endpoint = Deno.env.get("GRAPHQL_ENDPOINT") ?? undefined;

  // Flags
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--out") {
      opts.outPath = args[i + 1] ?? opts.outPath;
      i++;
    } else if (a === "--json") {
      opts.jsonPath = args[i + 1] ?? "schema.json";
      i++;
    } else if (a === "--header") {
      const raw = args[i + 1];
      if (!raw || !raw.includes(":")) {
        console.error('Expected --header "Key: Value"');
        Deno.exit(2);
      }
      const [k, ...rest] = raw.split(":");
      opts.headers[k.trim().toLowerCase()] = rest.join(":").trim();
      i++;
    }
  }

  // Authorization from env token (if not already provided via --header)
  const token = Deno.env.get("GRAPHQL_TOKEN");
  if (token && !opts.headers["authorization"]) {
    opts.headers["authorization"] = `Bearer ${token}`;
  }

  return opts;
}

// ---- main ----
const opts = parseArgs(Deno.args);

if (!opts.endpoint) {
  console.error(
    "Usage: deno run -A extract-schema.ts <endpoint> [--out schema.graphql] [--json schema.json] [--header \"Key: Value\"]\n" +
      "Or set GRAPHQL_ENDPOINT env var.",
  );
  Deno.exit(1);
}

// Prepare standard introspection query
const query = getIntrospectionQuery({
  descriptions: true,
  schemaDescription: true,
  directiveIsRepeatable: true,
  specifiedByURL: true,
});

console.log(`🔎 Introspecting ${opts.endpoint} ...`);
const res = await fetch(opts.endpoint, {
  method: "POST",
  headers: opts.headers,
  body: JSON.stringify({ query }),
});

if (!res.ok) {
  console.error(`HTTP ${res.status} ${res.statusText}`);
  const text = await res.text().catch(() => "");
  if (text) console.error(text);
  Deno.exit(1);
}

type IntrospectionResult = { data?: unknown; errors?: unknown };
const payload = (await res.json()) as IntrospectionResult;

if (payload.errors) {
  console.error("⚠️ Server returned GraphQL errors:");
  console.error(JSON.stringify(payload.errors, null, 2));
  if (!payload.data) {
    console.error(
      "It looks like introspection may be disabled. " +
        "Enable introspection on the server or extract the schema from your source code.",
    );
    Deno.exit(1);
  }
}

if (!payload.data) {
  console.error("No 'data' field in response. Cannot build schema.");
  Deno.exit(1);
}

try {
  // Convert introspection JSON -> GraphQLSchema -> SDL
  const schema = buildClientSchema(payload.data as any);
  const sdl = printSchema(schema);

  await Deno.writeTextFile(opts.outPath, sdl);
  console.log(`✅ Wrote SDL: ${opts.outPath}`);

  if (opts.jsonPath) {
    await Deno.writeTextFile(opts.jsonPath, JSON.stringify(payload, null, 2));
    console.log(`🧾 Wrote raw introspection JSON: ${opts.jsonPath}`);
  }
} catch (e) {
  console.error("Failed to build/print schema from introspection:");
  console.error(e);
  Deno.exit(1);
}
