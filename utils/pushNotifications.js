import { createRequire } from 'module';
import { pool } from '../config/db.js';
const require = createRequire(import.meta.url);
// web-push is CommonJS; require works reliably in ESM.
const webpush = require('web-push');
let configured = false;
let ensureTablePromise = null;
const FALLBACK_SUBJECT = 'https://www.scrapco.app';
function normalizeKey(key) {
  if (!key) return '';
  return String(key).trim();
}
/**
 * The VAPID "subject" tells push services (Apple, Google) who is sending.
 * Apple rejects made-up domains such as mailto:admin@scrapco.local, so only a
 * real https URL or a mailto with a routable domain is accepted; anything else
 * falls back to the website address.
 */
export function resolveVapidSubject(raw) {
  const value = normalizeKey(raw);
  if (/^https:\/\/[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(value) && !/(localhost|\.local\b|\.test\b|\.invalid\b|\.example\b)/i.test(value)) return value;
  const mail = /^mailto:[^\s@]+@([^\s@]+\.[a-z]{2,})$/i.exec(value);
  if (mail && !/(localhost|\.local$|\.test$|\.invalid$|\.example$)/i.test(mail[1])) return value;
  return FALLBACK_SUBJECT;
}
export function getVapidPublicKey() {
  return normalizeKey(process.env.VAPID_PUBLIC_KEY);
}
function configureWebPush() {
  if (configured) return;
  const publicKey = normalizeKey(process.env.VAPID_PUBLIC_KEY);
  const privateKey = normalizeKey(process.env.VAPID_PRIVATE_KEY);
  if (!publicKey || !privateKey) {
    return; // not configured
  }
  webpush.setVapidDetails(resolveVapidSubject(process.env.VAPID_SUBJECT), publicKey, privateKey);
  configured = true;
}
async function ensureTable() {
  if (ensureTablePromise) return ensureTablePromise;
  ensureTablePromise = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS vendor_push_subscriptions (
        id bigserial PRIMARY KEY,
        vendor_id text NOT NULL,
        endpoint text NOT NULL UNIQUE,
        subscription jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_vendor_push_subscriptions_vendor_id
      ON vendor_push_subscriptions(vendor_id);
    `);
  })();
  return ensureTablePromise;
}
export async function upsertVendorPushSubscription({ vendor_id, subscription }) {
  if (!vendor_id) throw new Error('vendor_id required');
  if (!subscription || !subscription.endpoint) throw new Error('subscription.endpoint required');
  await ensureTable();
  const endpoint = String(subscription.endpoint);
  const subJson = subscription;
  await pool.query(
    `
    INSERT INTO vendor_push_subscriptions (vendor_id, endpoint, subscription)
    VALUES ($1, $2, $3)
    ON CONFLICT (endpoint)
    DO UPDATE SET vendor_id = EXCLUDED.vendor_id, subscription = EXCLUDED.subscription, updated_at = now();
    `,
    [String(vendor_id), endpoint, subJson]
  );
}
async function deleteSubscriptionByEndpoint(endpoint) {
  await ensureTable();
  await pool.query('DELETE FROM vendor_push_subscriptions WHERE endpoint = $1', [String(endpoint)]);
}
/** How many devices of this vendor can receive push notifications. */
export async function getVendorPushStatus(vendor_id) {
  const configuredOnServer = Boolean(normalizeKey(process.env.VAPID_PUBLIC_KEY) && normalizeKey(process.env.VAPID_PRIVATE_KEY));
  if (!vendor_id) return { configured: configuredOnServer, devices: 0 };
  await ensureTable();
  const resp = await pool.query('SELECT count(*)::int AS n FROM vendor_push_subscriptions WHERE vendor_id = $1', [String(vendor_id)]);
  return { configured: configuredOnServer, devices: resp.rows?.[0]?.n || 0 };
}
/**
 * Push a notification to every device the vendor registered.
 * `ttl` is how long the push service may hold it while the phone is off or
 * offline; a request offer is useless after its 2 minutes, a notice is not.
 */
export async function sendPushToVendor({ vendor_id, title, body, url, tag, data = {}, ttl = 3600, urgency = 'high' }) {
  configureWebPush();
  const publicKey = normalizeKey(process.env.VAPID_PUBLIC_KEY);
  const privateKey = normalizeKey(process.env.VAPID_PRIVATE_KEY);
  if (!publicKey || !privateKey) return { enabled: false, sent: 0, failed: 0, devices: 0 };
  await ensureTable();
  const resp = await pool.query(
    'SELECT endpoint, subscription FROM vendor_push_subscriptions WHERE vendor_id = $1',
    [String(vendor_id)]
  );
  const payload = JSON.stringify({
    title: String(title || 'New pickup offer'),
    body: String(body || ''),
    url: String(url || '/'),
    ...(tag ? { tag: String(tag) } : {}),
    data,
  });
  let sent = 0;
  let failed = 0;
  for (const row of resp.rows || []) {
    const subscription = row.subscription;
    const endpoint = row.endpoint;
    try {
      await webpush.sendNotification(subscription, payload, { TTL: ttl, urgency });
      sent += 1;
    } catch (err) {
      failed += 1;
      const status = err?.statusCode || err?.status;
      // 404/410 => subscription expired
      if (status === 404 || status === 410) {
        try {
          await deleteSubscriptionByEndpoint(endpoint);
        } catch (_e) {}
      } else {
        // eslint-disable-next-line no-console
        console.warn(`[PUSH] send failed vendor=${vendor_id} status=${status || 'n/a'} ${String(err?.body || err?.message || '').slice(0, 200)}`);
      }
    }
  }
  return { enabled: true, sent, failed, devices: (resp.rows || []).length };
}
