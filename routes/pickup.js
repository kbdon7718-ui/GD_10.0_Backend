import express from 'express';
import { pool } from '../config/db.js';
import { isOpaqueId, loadScrapNames, pickItems, resolveScrapName, summarizeItems } from '../utils/pickupEnrichment.js';

// Helper to obtain a fetch implementation that works in Node 18+ (global fetch)
// or falls back to the node-fetch package when present.
async function getFetch() {
  if (typeof fetch === 'function') return fetch;
  try {
    const mod = await import('node-fetch');
    return mod.default || mod;
  } catch (e) {
    throw new Error('No fetch implementation available. Install node-fetch or use Node 18+');
  }
}

const router = express.Router();

/*
  Pickup module (isolated)
  - No changes to existing tables or logic
  - Stores only vendor-visible mirror of customer requests
  - No PII stored
*/

// Receive minimal customer request (incoming webhook from customer backend)
// Body: { request_id, latitude, longitude, scrap_type, estimated_weight }
router.post('/receive', async (req, res) => {
  const client = await pool.connect();
  try {
    const { request_id, latitude, longitude, scrap_type, estimated_weight } = req.body;
    if (!request_id || !latitude || !longitude || !scrap_type) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await client.query(
      `
      INSERT INTO pickup_orders
      (id, customer_request_id, latitude, longitude, scrap_type, estimated_weight, status)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'open')
      ON CONFLICT (customer_request_id) DO NOTHING
      `,
      [request_id, latitude, longitude, scrap_type, estimated_weight || null]
    );

    res.json({ success: true });
  } catch (err) {
    console.error('PICKUP RECEIVE ERROR', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// Update vendor current location
// Body: { vendor_id, latitude, longitude }
router.post('/vendor-location', async (req, res) => {
  const client = await pool.connect();
  try {
    const { vendor_id, latitude, longitude } = req.body;
    if (!vendor_id || !latitude || !longitude) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    await client.query(
      `INSERT INTO vendor_current_location (vendor_id, latitude, longitude, last_updated)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (vendor_id) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, last_updated = NOW()`,
      [vendor_id, latitude, longitude]
    );

    res.json({ success: true });
  } catch (err) {
    console.error('VENDOR LOCATION UPDATE ERROR', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// Fetch nearby open pickup orders for a vendor
// Query params: vendor_id, radius_km (optional, default 10)
router.get('/nearby', async (req, res) => {
  try {
    const { vendor_id, radius_km = 10 } = req.query;
    if (!vendor_id) return res.status(400).json({ error: 'vendor_id required' });

    // Get vendor location
    const loc = await pool.query('SELECT latitude, longitude, last_updated FROM vendor_current_location WHERE vendor_id = $1', [vendor_id]);
    if (loc.rowCount === 0) return res.status(200).json({ success: true, pickups: [] });

    const { latitude, longitude, last_updated } = loc.rows[0];

    // If vendor offline (no update in 5 minutes) indicate offline flag in response
    const offline = new Date() - new Date(last_updated) > 5 * 60 * 1000;

    // Calculate distance at query time using Postgres earthdistance / haversine fallback
    // We'll use Haversine formula in SQL to avoid extension dependency

    // HAVING without GROUP BY is invalid for a non-aggregate expression, so the
    // distance is computed in a sub-select and filtered in the outer WHERE.
    // LEAST/GREATEST keeps acos() inside [-1, 1] when the points coincide.
    const q = `
      SELECT * FROM (
        SELECT id, customer_request_id, latitude, longitude, scrap_type, estimated_weight, status, assigned_vendor_id,
        ( 6371 * acos( LEAST(1, GREATEST(-1,
            cos( radians($1) ) * cos( radians( latitude ) ) * cos( radians( longitude ) - radians($2) )
            + sin( radians($1) ) * sin( radians( latitude ) )
        )) ) ) AS distance_km
        FROM pickup_orders
        WHERE status = 'open'
      ) nearby
      WHERE distance_km <= $3
      ORDER BY distance_km ASC
      LIMIT 100
    `;

    const pickups = (await pool.query(q, [latitude, longitude, Number(radius_km)])).rows;
    const scrapNames = await loadScrapNames();

    // Hide customer_request_id from listing (it's not PII), but do not reveal customer contact
    const sanitized = pickups.map(p => ({
      id: p.id,
      request_id: p.customer_request_id,
      scrap_type: resolveScrapName(p.scrap_type, scrapNames) || (isOpaqueId(String(p.scrap_type || '')) ? '' : p.scrap_type),
      estimated_weight: p.estimated_weight,
      latitude: p.latitude,
      longitude: p.longitude,
      distance_km: Number(p.distance_km).toFixed(2),
      status: p.status
    }));

    res.json({ success: true, offline, pickups: sanitized });
  } catch (err) {
    console.error('NEARBY PICKUPS ERROR', err);
    res.status(500).json({ error: err.message });
  }
});

// Accept a pickup (vendor)
// Body: { vendor_id, pickup_id }
router.post('/accept', async (req, res) => {
  const client = await pool.connect();
  try {
    const { vendor_id, pickup_id } = req.body;
    if (!vendor_id || !pickup_id) return res.status(400).json({ error: 'Missing fields' });

    await client.query('BEGIN');

    // Lock row and ensure open
    const lockRes = await client.query('SELECT * FROM pickup_orders WHERE id = $1 FOR UPDATE', [pickup_id]);
    if (lockRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pickup not found' });
    }

    const row = lockRes.rows[0];
    if (row.status !== 'open') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Pickup not open' });
    }

    // Assign and update status
    await client.query('UPDATE pickup_orders SET status = $1, assigned_vendor_id = $2 WHERE id = $3', ['accepted', vendor_id, pickup_id]);

    await client.query('COMMIT');

    // Notify customer backend (fire-and-forget)
    // Customer backend URL should be provided via env: CUSTOMER_BACKEND_NOTIFY_URL
    try {
      const notifyUrl = process.env.CUSTOMER_BACKEND_NOTIFY_URL; // e.g. https://customer-app.example.com/api/pickups/accepted
      if (notifyUrl) {
        // minimal fetch without blocking
        (async () => {
          try {
            const _fetch = await getFetch();
            await _fetch(notifyUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ request_id: row.customer_request_id, vendor_id })
            });
          } catch (e) {
            console.error('Notify error', e);
          }
        })();
      }
    } catch (e) {}

    res.json({ success: true });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (e) {}
    console.error('ACCEPT PICKUP ERROR', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

export default router;

// -----------------------------
// Optional: Poll customer Supabase for new requests
// Requires these env vars in backend .env:
// CUSTOMER_SUPABASE_URL (e.g. https://yourproject.supabase.co)
// CUSTOMER_SUPABASE_KEY (service role or anon key with read access)
// PICKUP_SYNC_INTERVAL_MS (optional, default 30000)
// This function is safe-noop if vars are missing.
export function startPickupSync() {
  const url = process.env.CUSTOMER_SUPABASE_URL;
  const key = process.env.CUSTOMER_SUPABASE_KEY;
  if (!url || !key) {
    console.log('Pickup sync disabled (no CUSTOMER_SUPABASE_URL / KEY)');
    return;
  }

  const intervalMs = Number(process.env.PICKUP_SYNC_INTERVAL_MS) || 30000;
  console.log('Starting pickup sync from customer Supabase every', intervalMs, 'ms');

  const fetchAndUpsert = async () => {
    try {
      const fetch = await getFetch();
      // Query customer `pickups` table. Customer schema may store items in `pickup_items`.
      // We request id (as request_id), latitude, longitude, status and embed pickup_items.
      // Supabase REST allows embedding related tables: pickups?select=id,latitude,longitude,status,pickup_items(estimated_quantity,scrap_type_id)&status=eq.REQUESTED
      const q = `${url.replace(/\/+$/, '')}/rest/v1/pickups?select=*,pickup_items(*)&status=eq.REQUESTED`;
      const resp = await fetch(q, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Accept: 'application/json',
        },
      });
      if (!resp.ok) {
        const txt = await resp.text();
        console.error('Pickup sync fetch failed:', resp.status, txt);
        return;
      }
      const rows = await resp.json();
      if (!Array.isArray(rows) || rows.length === 0) return;

      const scrapNames = await loadScrapNames();

      for (const r of rows) {
        // Map customer's row shape to our vendor mirror shape
        const request_id = r.request_id || r.id || r.requestId;
        const latitude = Number(r.latitude);
        const longitude = Number(r.longitude);
        // Join every item's readable scrap name and sum the estimated weights.
        const summary = summarizeItems(pickItems(r), scrapNames);
        let scrap_type = summary.names.join(', ');
        let estimated_weight = summary.quantity;
        // fallback fields
        scrap_type = scrap_type || resolveScrapName(r.scrap_type || r.scrapType, scrapNames) || 'unknown';
        estimated_weight = estimated_weight != null ? estimated_weight : (r.estimated_weight != null ? Number(r.estimated_weight) : null);
        if (!request_id || Number.isNaN(latitude) || Number.isNaN(longitude)) continue;

        try {
          await pool.query(
            `INSERT INTO pickup_orders (id, customer_request_id, latitude, longitude, scrap_type, estimated_weight, status, created_at)
             VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'open', NOW())
             ON CONFLICT (customer_request_id) DO NOTHING`,
            [request_id, latitude, longitude, scrap_type, estimated_weight]
          );
        } catch (e) {
          console.error('Failed upsert pickup order for', request_id, e.message || e);
        }
      }
    } catch (err) {
      console.error('Pickup sync error:', err.message || err);
    }
  };

  // run immediately and on interval
  fetchAndUpsert();
  const id = setInterval(fetchAndUpsert, intervalMs);

  // return stop function
  return () => clearInterval(id);
}
