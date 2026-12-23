import type { Manifest, ManifestOperation } from '../spec-manifest.js';

/**
 * The operations only a person at a terminal may run: they cannot be undone (deletes, a secret rotation) or send
 * something to a third party (tests). One list for the generated commands and `invd api`. Each says what happens.
 * `tests/unit/shared/consent.test.ts` fails on a DELETE of the manifest that is missing here.
 */
export const IN_PERSON: Readonly<Record<string, string>> = {
  deleteAlert: 'It deletes the alert for good.',
  deleteAlertUser: 'It erases the end user with all their alerts, events and deliveries, for good.',
  deleteScript: 'It deletes the script and its versions for good.',
  deleteWebhook: 'It deletes the webhook for good; alerts stop delivering to it.',
  rotateWebhookSecret: 'It replaces the signing secret; the old one stops working after 24 hours.',
  testAlert: 'It sends a test event to the alert\'s webhooks.',
  testWebhook: 'It sends a test event to the webhook\'s address.',
};

/** A decision on a change an AI assistant prepared: made on the approval page only, never from a shell. */
const APPROVAL_DECISION = /^\/v1\/me\/change-approvals\/[^/]+:(?:approve|decline)$/;

/**
 * The path the API routes: decoded, without empty or trailing segments, from its `/v1` on. Given the path of the URL that
 * is really sent, so a `base_url` that already holds `/v1` (or a proxy's prefix) hides nothing.
 */
function routedPath(path: string): string {
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // a stray `%`: compared as typed
  }
  const routed = `/${decoded.split('/').filter(Boolean).join('/')}`;
  const version = routed.indexOf('/v1/');
  return version < 0 ? routed : routed.slice(version);
}

export const isApprovalDecision = (path: string): boolean => APPROVAL_DECISION.test(routedPath(path));

/** The manifest operation a raw request reaches; the template with the most fixed text wins (`/x/summary` over `/x/{id}`). */
export function operationAt(manifest: Manifest, method: string, path: string): ManifestOperation | undefined {
  const routed = routedPath(path);
  const pattern = (template: string) =>
    new RegExp(`^${template.split(/\{[^}]+\}/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`);
  const fixedLength = (operation: ManifestOperation) => operation.path.replace(/\{[^}]+\}/g, '').length;
  return manifest.operations
    .filter(operation => operation.method === method.toLowerCase() && pattern(operation.path).test(routed))
    .sort((a, b) => fixedLength(b) - fixedLength(a))[0];
}

/** How many alerts a batch body deletes (`items[].op`): the one delete that is not a DELETE. */
function batchDeletes(body: unknown): number {
  const items: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'items') : undefined;
  if (!Array.isArray(items)) return 0;
  return items.filter((item: unknown) => typeof item === 'object' && item !== null && Reflect.get(item, 'op') === 'delete').length;
}

/** What a person must agree to before this request, if anything. Any DELETE counts, also one the manifest does not know. */
export function inPersonEffect(method: string, operation: ManifestOperation | undefined, body?: unknown): string | undefined {
  const known = operation ? IN_PERSON[operation.operationId] : undefined;
  const deletes = operation?.operationId === 'batchAlerts' ? batchDeletes(body) : 0;
  if (deletes > 0) return `It deletes ${deletes} alert${deletes === 1 ? '' : 's'} for good.`;
  return known ?? (method.toUpperCase() === 'DELETE' ? 'It deletes this resource for good.' : undefined);
}
