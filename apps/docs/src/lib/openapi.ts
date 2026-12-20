/**
 * The public face of the Indexer API OpenAPI document (P06): admin and internal routes are dropped
 * (they need operator tokens and are not part of the public contract), and the server is the API
 * of the documented network.
 */
import { ENDPOINTS, type DegenEnv } from '@degen/config';

interface OpenApiDoc {
  servers?: Array<{ url: string }>;
  paths: Record<string, unknown>;
  [key: string]: unknown;
}

export const PRIVATE_ROUTE = /^\/v1\/(admin|internal)(\/|$)/;

export function publicOpenApi(rawJson: string, env: DegenEnv): OpenApiDoc {
  const doc = JSON.parse(rawJson) as OpenApiDoc;
  const paths: Record<string, unknown> = {};
  for (const [p, item] of Object.entries(doc.paths)) if (!PRIVATE_ROUTE.test(p)) paths[p] = item;
  return { ...doc, paths, servers: [{ url: ENDPOINTS[env].api.replace(/\/+$/, '') }] };
}
