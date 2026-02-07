import { createRequire } from 'module';
import { pool } from '../config/db.js';

const require = createRequire(import.meta.url);
// web-push is CommonJS; require works reliably in ESM.
const webpush = require('web-push');

let configured = false;
let ensureTablePromise = null;

function normalizeKey(key) {
  if (!key) return '';
  return String(key).trim();
}

export function getVapidPublicKey() {
  return normalizeKey(process.env.VAPID_PUBLIC_KEY);
}

function configureWebPush() {
  if (configured) return;

  const publicKey = normalizeKey(process.env.VAPID_PUBLIC_KEY);
  const privateKey = normalizeKey(process.env.VAPID_PRIVATE_KEY);
  const subject = normalizeKey(process.env.VAPID_SUBJECT || 'mailto:admin@scrapco.local');

  if (!publicKey || !privateKey) {
    return; // not configured
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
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

export async function sendPushToVendor({ vendor_id, title, body, url, data = {} }) {
  configureWebPush();
  const publicKey = normalizeKey(process.env.VAPID_PUBLIC_KEY);
  const privateKey = normalizeKey(process.env.VAPID_PRIVATE_KEY);
  if (!publicKey || !privateKey) return { enabled: false, sent: 0 };

  await ensureTable();

  const resp = await pool.query(
    'SELECT endpoint, subscription FROM vendor_push_subscriptions WHERE vendor_id = $1',
    [String(vendor_id)]
  );

  const payload = JSON.stringify({
    title: String(title || 'New pickup offer'),
    body: String(body || ''),
    url: String(url || '/'),
    data,
  });

  let sent = 0;
  for (const row of resp.rows || []) {
    const subscription = row.subscription;
    const endpoint = row.endpoint;
    try {
      await webpush.sendNotification(subscription, payload);
      sent += 1;
    } catch (err) {
      const status = err?.statusCode || err?.status;
      // 404/410 => subscription expired
      if (status === 404 || status === 410) {
        try {
          await deleteSubscriptionByEndpoint(endpoint);
        } catch (_e) {}
      }
    }
  }

  return { enabled: true, sent };
}
