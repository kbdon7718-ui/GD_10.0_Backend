import express from "express";
import { pool } from "../config/db.js";
import { requireVendorSupabase } from "../middleware/requireVendorSupabase.js";
import { createHmac } from "crypto";
import { getVapidPublicKey, getVendorPushStatus, sendPushToVendor, upsertVendorPushSubscription } from '../utils/pushNotifications.js';
import { listVendorPickups, normalizeOffer } from '../utils/pickupEnrichment.js';

const router = express.Router();

// A signed-in vendor may only act as themselves. requireVendorRouteAccess has
// already resolved req.vendorProfile for every non-public route; pin vendor_id
// to it so a client cannot read or accept another vendor's offers.
router.use((req, res, next) => {
  const own = req.vendorProfile?.vendor_id ? String(req.vendorProfile.vendor_id) : null;
  if (!own) return next();
  const claimed = req.body?.vendor_id ?? req.query?.vendor_id;
  if (claimed != null && claimed !== '' && String(claimed) !== own) {
    return res.status(403).json({ success: false, error: 'You can only act on your own vendor account' });
  }
  if (req.body && typeof req.body === 'object') req.body.vendor_id = own;
  next();
});

// Simple SSE subscription store: vendor_id -> Set of response objects
const sseClients = new Map();

// Pending offers store (in-memory)
// vendor_id -> Array<{ request_id, ...offer, received_at, expires_at }>
// This makes offers visible even if the vendor app wasn't connected to SSE at the time.
const pendingOffers = new Map();

function getOfferRequestId(offer) {
  if (!offer) return null;
  return offer.request_id || offer.requestId || offer.pickup_id || offer.pickupId || offer.id || null;
}

function computeOfferExpiryMs(offer) {
  if (!offer) return null;

  const expiresAt = offer.expires_at || offer.expiresAt;
  if (expiresAt) {
    const ms = Date.parse(String(expiresAt));
    if (!Number.isNaN(ms)) return ms;
  }

  const ttlSeconds = offer.ttl_seconds ?? offer.ttlSeconds ?? offer.expires_in ?? offer.expiresIn;
  if (ttlSeconds != null && ttlSeconds !== '') {
    const s = Number(ttlSeconds);
    if (Number.isFinite(s) && s > 0) return Date.now() + s * 1000;
  }

  // fallback: 2 minutes from received_at (matches the vendor app countdown)
  const receivedAt = offer.received_at || offer.receivedAt;
  const base = receivedAt ? Date.parse(String(receivedAt)) : Date.now();
  return (Number.isNaN(base) ? Date.now() : base) + 120 * 1000;
}

function prunePendingOffersForVendor(vendor_id) {
  const key = String(vendor_id);
  const arr = pendingOffers.get(key);
  if (!Array.isArray(arr) || arr.length === 0) return [];

  const now = Date.now();
  const kept = arr.filter((o) => {
    const exp = computeOfferExpiryMs(o);
    return !exp || now <= exp;
  });

  if (kept.length) pendingOffers.set(key, kept);
  else pendingOffers.delete(key);

  return kept;
}

function addPendingOffer(vendor_id, offer) {
  const key = String(vendor_id);
  const id = getOfferRequestId(offer);
  if (!id) return;

  const existing = prunePendingOffersForVendor(key);
  const withoutDup = existing.filter((o) => getOfferRequestId(o) !== id);
  pendingOffers.set(key, [offer, ...withoutDup].slice(0, 20));
}

function removePendingOffer(vendor_id, request_id) {
  const key = String(vendor_id);
  const arr = pendingOffers.get(key);
  if (!Array.isArray(arr) || arr.length === 0) return;
  const next = arr.filter((o) => getOfferRequestId(o) !== String(request_id));
  if (next.length) pendingOffers.set(key, next);
  else pendingOffers.delete(key);
}

async function getFetch() {
  if (typeof fetch === 'function') return fetch;
  try {
    const mod = await import('node-fetch');
    return mod.default || mod;
  } catch (e) {
    throw new Error('No fetch implementation available. Install node-fetch or use Node 18+');
  }
}

function sendSse(vendor_id, event, data) {
  const set = sseClients.get(String(vendor_id)) || new Set();
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    try { res.write(payload); } catch (e) { /* ignore */ }
  }
}

function signBodyHex(rawBodyString) {
  const secret = process.env.VENDOR_WEBHOOK_SECRET;
  if (!secret) return null;
  return createHmac('sha256', secret).update(rawBodyString).digest('hex');
}

async function getVendorEnrichment(vendor_id) {
  if (!vendor_id) return {};
  try {
    const vendorRes = await pool.query(
      'SELECT id AS vendor_id, name AS vendor_name, vendor_type FROM vendors WHERE id = $1 LIMIT 1',
      [vendor_id]
    );
    if (vendorRes.rowCount === 0) return {};
    const row = vendorRes.rows[0] || {};
    // The vendor's login phone lets the customer call their pickup partner.
    let phone = null;
    try {
      const phoneRes = await pool.query(
        "SELECT phone FROM profiles WHERE vendor_id = $1 AND phone IS NOT NULL AND phone <> '' ORDER BY created_at ASC LIMIT 1",
        [vendor_id]
      );
      phone = phoneRes.rows?.[0]?.phone || null;
    } catch (_e) {
      phone = null;
    }
    return {
      vendor_name: row.vendor_name,
      vendorName: row.vendor_name,
      vendor_type: row.vendor_type,
      vendorType: row.vendor_type,
      ...(phone ? { vendor_phone: phone, vendorPhone: phone } : {}),
    };
  } catch (_e) {
    return {};
  }
}

async function forwardJson({ url, payload }) {
  const _fetch = await getFetch();
  const body = JSON.stringify(payload);
  const sig = signBodyHex(body);

  const headers = { 'Content-Type': 'application/json' };
  if (sig) headers['x-scrapco-signature'] = sig;

  let resp;
  try {
    resp = await _fetch(url, { method: 'POST', headers, body });
  } catch (err) {
    const causeCode = err?.cause?.code;
    const message = causeCode
      ? `Customer backend unreachable (${url}): ${causeCode}`
      : `Customer backend unreachable (${url}): ${err?.message || 'fetch failed'}`;
    const e = new Error(message);
    e.status = 502;
    throw e;
  }

  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    const safeTxt = String(txt || resp.statusText || '').slice(0, 1200);
    const safeBody = String(body || '').slice(0, 800);
    const e = new Error(
      `Customer backend error ${resp.status} at ${url}: ${safeTxt || 'Unknown error'} (sent: ${safeBody})`
    );
    // Preserve the upstream HTTP status (409, 400, etc.) so the client can react appropriately.
    e.status = resp.status;
    throw e;
  }
  return resp.json().catch(() => ({}));
}

// Base URL of the customer system, derived from the accept URL that is
// already configured (or CUSTOMER_BACKEND_URL when set).
function customerBackendUrl(path) {
  const explicit = String(process.env.CUSTOMER_BACKEND_URL || '').trim();
  let base = explicit;
  if (!base && process.env.CUSTOMER_BACKEND_ACCEPT_URL) {
    try {
      base = new URL(process.env.CUSTOMER_BACKEND_ACCEPT_URL).origin;
    } catch (_e) {
      base = '';
    }
  }
  if (!base) return null;
  return `${base.replace(/\/+$/, '')}${path}`;
}

// Turn the customer system's reply into a short message for the vendor app.
function upstreamMessage(err, fallback) {
  const m = /\{.*\}/s.exec(String(err?.message || ''));
  if (m) {
    try {
      const parsed = JSON.parse(m[0]);
      if (parsed?.error) return String(parsed.error);
    } catch (_e) {}
  }
  return fallback;
}

// SSE endpoint for vendor clients to receive offers
router.get('/events', (req, res) => {
  const vendor_id = req.vendorProfile?.vendor_id || req.query.vendor_id;
  if (!vendor_id) return res.status(400).json({ error: 'vendor_id required' });
  res.setHeader('Content-Type', 'text/event-stream');
  // no-transform helps prevent proxies from buffering SSE
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // Allow cross-origin SSE from deployed frontend
  res.setHeader('Access-Control-Allow-Origin', '*');
  // Disable proxy buffering where supported
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  // Send an initial comment so the client sees an open stream quickly.
  try { res.write(':ok\n\n'); } catch (_e) {}

  const set = sseClients.get(String(vendor_id)) || new Set();
  set.add(res);
  sseClients.set(String(vendor_id), set);

  // Keep-alive ping to avoid idle timeouts on mobile/proxies.
  const heartbeat = setInterval(() => {
    try { res.write(':keep-alive\n\n'); } catch (_e) {}
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    set.delete(res);
    if (set.size === 0) sseClients.delete(String(vendor_id));
  });
});

// Vendor fetches pending offers (for when SSE was not connected)
router.get('/pending-offers', (req, res) => {
  try {
    const vendor_id = req.vendorProfile?.vendor_id || req.query.vendor_id;
    if (!vendor_id) return res.status(400).json({ error: 'vendor_id required' });
    const offers = prunePendingOffersForVendor(vendor_id);
    return res.json({ success: true, offers });
  } catch (err) {
    console.error('pending-offers error', err);
    return res.status(500).json({ error: err?.message || 'Failed to load pending offers' });
  }
});

// Push notifications (Web Push)
router.get('/push/public-key', (req, res) => {
  const key = getVapidPublicKey();
  if (!key) return res.status(400).json({ error: 'VAPID_PUBLIC_KEY not configured' });
  return res.json({ success: true, publicKey: key });
});

// Is this vendor reachable by push? (used by the app to repair a lost subscription)
router.get('/push/status', async (req, res) => {
  try {
    const vendor_id = req.vendorProfile?.vendor_id || req.query.vendor_id;
    if (!vendor_id) return res.status(400).json({ error: 'vendor_id required' });
    return res.json({ success: true, ...(await getVendorPushStatus(vendor_id)) });
  } catch (err) {
    console.error('push status error', err);
    return res.status(500).json({ error: 'Could not check notifications' });
  }
});
// Sends a harmless test notification to the vendor's own devices only.
router.post('/push/test', async (req, res) => {
  try {
    const vendor_id = req.vendorProfile?.vendor_id || req.body?.vendor_id;
    if (!vendor_id) return res.status(400).json({ error: 'vendor_id required' });
    const result = await sendPushToVendor({
      vendor_id,
      title: 'Test notification',
      body: 'Notifications are working on this phone. New pickup requests will look like this.',
      url: '/',
      tag: 'push-test',
      ttl: 300,
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    console.error('push test error', err);
    return res.status(500).json({ error: 'Could not send the test notification' });
  }
});
router.post('/push/subscribe', async (req, res) => {
  try {
    const { vendor_id, subscription } = req.body || {};
    if (!vendor_id) return res.status(400).json({ error: 'vendor_id required' });
    if (!subscription) return res.status(400).json({ error: 'subscription required' });
    await upsertVendorPushSubscription({ vendor_id, subscription });
    return res.json({ success: true });
  } catch (err) {
    console.error('push subscribe error', err);
    return res.status(500).json({ error: err?.message || 'Failed to subscribe' });
  }
});

// Vendor posts live location which this backend forwards to the customer system
router.post('/live-location', async (req, res) => {
  try {
    const { vendor_id, latitude, longitude, offer_url } = req.body;
    if (!vendor_id || latitude == null || longitude == null) return res.status(400).json({ error: 'vendor_id, latitude and longitude required' });
    const url = process.env.CUSTOMER_BACKEND_LOCATION_URL; // e.g. https://customer.example.com/api/vendor-location
    if (!url) return res.status(400).json({ error: 'Customer backend URL not configured' });
    const _fetch = await getFetch();
    const payload = JSON.stringify({ vendor_id, latitude, longitude, ...(offer_url ? { offer_url } : {}) });
    // Sign the request like every other call to the customer backend. The customer backend only
    // accepts a new vendor or a changed offer_url when this signature is valid.
    const sig = signBodyHex(payload);
    const upstream = await _fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(sig ? { 'x-scrapco-signature': sig } : {}) },
      body: payload
    });
    if (!upstream.ok) {
      // Keep the vendor app working, but make the problem visible in the logs.
      const txt = await upstream.text().catch(() => '');
      console.warn(`live-location rejected by customer backend (${upstream.status}): ${String(txt).slice(0, 200)}`);
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('live-location forward error', err);
    return res.status(500).json({ error: err.message });
  }
});

// Customer (or sync) can POST an offer to this endpoint; we forward it to connected vendor SSE clients
router.post('/offer', async (req, res) => {
  try {
    const { vendor_id, ...rest } = req.body || {};
    const request_id = rest?.request_id || rest?.requestId || rest?.pickup_id || rest?.pickupId || rest?.id;
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });

    // Keep all extra fields (customer_name, address, amount, etc.) if customer backend sends them.
    // Avoid storing vendor_id inside the offer object.
    // Resolve readable scrap type / weight / customer name so the vendor never
    // sees raw ids or "N/A" when the customer system sent them indirectly.
    const enriched = await normalizeOffer({ ...rest, request_id });
    const receivedAt = Date.now();
    const offer = {
      ...enriched,
      request_id,
      received_at: new Date(receivedAt).toISOString(),
    };
    // Fix the deadline once, at receipt. A bare ttl would otherwise be
    // re-evaluated against "now" on every read and the offer would never expire.
    if (!offer.expires_at && !offer.expiresAt) {
      const ttl = Number(offer.ttl_seconds ?? offer.ttlSeconds ?? offer.expires_in ?? offer.expiresIn);
      const seconds = Number.isFinite(ttl) && ttl > 0 ? ttl : 120;
      offer.expires_at = new Date(receivedAt + seconds * 1000).toISOString();
    }
    // Persist for later retrieval
    addPendingOffer(vendor_id, offer);
    // Forward to SSE clients
    sendSse(vendor_id, 'pickup_offer', offer);

    // Trigger push notification (if the vendor subscribed)
    try {
      const scrap = offer?.scrap_type || offer?.scrapType || 'scrap';
      const qty = offer?.estimated_quantity ?? offer?.estimated_weight ?? offer?.estimatedWeight ?? '';
      const who = offer?.customer_name || offer?.customer_email || '';
      const parts = [String(scrap), qty ? `${qty} kg` : '', who].filter(Boolean);
      const body = parts.join(' • ');
      await sendPushToVendor({
        vendor_id,
        title: 'New pickup request',
        body,
        url: '/?tab=pickup',
        tag: `offer-${offer.request_id}`,
        data: { request_id: offer.request_id },
        // The vendor has 2 minutes to answer; a late push is worse than none.
        ttl: 120,
        urgency: 'high',
      });
    } catch (_e) {
      // Ignore push failures; SSE + pending offers still work.
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('offer forward error', err);
    return res.status(500).json({ error: err.message });
  }
});

// Customer system withdraws an offer (another vendor accepted it, the search
// ring ended, or the customer cancelled). The vendor app drops it on its next poll.
router.post('/offer/withdraw', (req, res) => {
  const token = String(process.env.VENDOR_API_TOKEN || '').trim();
  if (token && token !== 'change_me') {
    const auth = String(req.headers.authorization || '');
    if (auth !== `Bearer ${token}`) return res.status(401).json({ error: 'Unauthorized' });
  }
  const { vendor_id, request_id } = req.body || {};
  if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
  removePendingOffer(vendor_id, request_id);
  sendSse(vendor_id, 'pickup_offer_withdrawn', { request_id: String(request_id) });
  return res.json({ success: true });
});
// --- Open orders board -------------------------------------------------------
// Orders nobody has taken yet. The customer system applies the privacy rules
// (no name, phone or full address until the vendor gets the order).
router.post('/board', async (req, res) => {
  try {
    const { vendor_id, latitude, longitude } = req.body || {};
    if (!vendor_id) return res.status(400).json({ error: 'vendor_id required' });
    const url = customerBackendUrl('/api/vendor/board');
    if (!url) return res.status(400).json({ error: 'Customer backend URL not configured' });
    const lat = Number(latitude);
    const lng = Number(longitude);
    const data = await forwardJson({
      url,
      payload: { vendor_id, ...(Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : {}) },
    });
    return res.json({ success: true, radiusKm: data?.radiusKm ?? null, posts: Array.isArray(data?.posts) ? data.posts : [] });
  } catch (err) {
    console.error('board forward error', err);
    return res.status(err?.status || 500).json({ error: upstreamMessage(err, 'Could not load open orders') });
  }
});

router.post('/board/accept', async (req, res) => {
  try {
    const { vendor_id, request_id } = req.body || {};
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
    const url = customerBackendUrl('/api/vendor/board/accept');
    if (!url) return res.status(400).json({ error: 'Customer backend URL not configured' });
    const enrich = await getVendorEnrichment(vendor_id);
    const data = await forwardJson({ url, payload: { vendor_id, request_id: String(request_id), ...enrich } });
    removePendingOffer(vendor_id, request_id);
    return res.json({ success: true, pickup: data?.pickup || null });
  } catch (err) {
    console.error('board accept forward error', err);
    return res.status(err?.status || 500).json({ error: upstreamMessage(err, 'Could not take this order') });
  }
});

router.post('/bids', async (req, res) => {
  try {
    const { vendor_id, request_id, amount, note } = req.body || {};
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
    const url = customerBackendUrl('/api/vendor/bids');
    if (!url) return res.status(400).json({ error: 'Customer backend URL not configured' });
    const enrich = await getVendorEnrichment(vendor_id);
    const data = await forwardJson({
      url,
      payload: { vendor_id, request_id: String(request_id), amount, note: note == null ? null : String(note).slice(0, 300), ...enrich },
    });
    return res.json({ success: true, offer: data?.offer || null });
  } catch (err) {
    console.error('bid forward error', err);
    return res.status(err?.status || 500).json({ error: upstreamMessage(err, 'Could not send your offer') });
  }
});

router.post('/bids/withdraw', async (req, res) => {
  try {
    const { vendor_id, request_id } = req.body || {};
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
    const url = customerBackendUrl('/api/vendor/bids/withdraw');
    if (!url) return res.status(400).json({ error: 'Customer backend URL not configured' });
    const data = await forwardJson({ url, payload: { vendor_id, request_id: String(request_id) } });
    return res.json({ success: true, withdrawn: Boolean(data?.withdrawn) });
  } catch (err) {
    console.error('bid withdraw forward error', err);
    return res.status(err?.status || 500).json({ error: upstreamMessage(err, 'Could not withdraw your offer') });
  }
});

// Customer system tells a vendor about something that changed (their price
// offer was accepted, the customer cancelled or chose another partner).
// Shown as a push notification and as an event for the open app.
router.post('/notify', async (req, res) => {
  const token = String(process.env.VENDOR_API_TOKEN || '').trim();
  if (token && token !== 'change_me') {
    const auth = String(req.headers.authorization || '');
    if (auth !== `Bearer ${token}`) return res.status(401).json({ error: 'Unauthorized' });
  }
  const { vendor_id, title, body, tag, request_id } = req.body || {};
  if (!vendor_id || !title) return res.status(400).json({ error: 'vendor_id and title required' });
  const notice = {
    title: String(title).slice(0, 80),
    body: String(body || '').slice(0, 200),
    tag: String(tag || `notice-${request_id || Date.now()}`).slice(0, 80),
    request_id: request_id ? String(request_id) : null,
  };
  sendSse(vendor_id, 'vendor_notice', notice);
  try {
    await sendPushToVendor({ vendor_id, title: notice.title, body: notice.body, url: '/', tag: notice.tag, data: { request_id: notice.request_id }, ttl: 6 * 3600, urgency: 'high' });
  } catch (_e) {
    // Push is best effort; the app also polls.
  }
  return res.json({ success: true });
});
// Vendor accepts an offer; forward acceptance to customer backend
router.post('/accept', async (req, res) => {
  try {
    const { vendor_id, request_id } = req.body;
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
    const url = process.env.CUSTOMER_BACKEND_ACCEPT_URL; // e.g. https://customer.example.com/api/pickups/accept
    if (!url) return res.status(400).json({ error: 'Customer accept URL not configured' });
    const enrich = await getVendorEnrichment(vendor_id);
    // Some customer backends use different key names (pickup_id, requestId, etc.).
    // Sending aliases keeps this vendor backend compatible without changing the vendor app payload.
    await forwardJson({
      url,
      payload: {
        vendor_id,
        vendorId: vendor_id,
        ...enrich,
        request_id,
        requestId: request_id,
        pickup_id: request_id,
        pickupId: request_id,
      },
    });

    removePendingOffer(vendor_id, request_id);
    return res.json({ success: true });
  } catch (err) {
    console.error('accept forward error', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Accept failed' });
  }
});

// Vendor rejects an offer; forward rejection to customer backend
router.post('/reject', async (req, res) => {
  try {
    const { vendor_id, request_id } = req.body;
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
    const url = process.env.CUSTOMER_BACKEND_REJECT_URL; // e.g. https://customer.example.com/api/pickups/reject
    if (!url) return res.status(400).json({ error: 'Customer reject URL not configured' });
    const enrich = await getVendorEnrichment(vendor_id);
    await forwardJson({
      url,
      payload: {
        vendor_id,
        vendorId: vendor_id,
        ...enrich,
        request_id,
        requestId: request_id,
        pickup_id: request_id,
        pickupId: request_id,
      },
    });

    removePendingOffer(vendor_id, request_id);
    return res.json({ success: true });
  } catch (err) {
    console.error('reject forward error', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Reject failed' });
  }
});

// Vendor status update: on the way
router.post('/on-the-way', async (req, res) => {
  try {
    const { vendor_id, request_id } = req.body;
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
    const url = process.env.CUSTOMER_BACKEND_ON_THE_WAY_URL;
    if (!url) return res.status(400).json({ error: 'Customer on-the-way URL not configured' });

    const enrich = await getVendorEnrichment(vendor_id);

    await forwardJson({
      url,
      payload: {
        vendor_id,
        vendorId: vendor_id,
        ...enrich,
        request_id,
        requestId: request_id,
        pickup_id: request_id,
        pickupId: request_id,
        status: 'on_the_way',
        pickup_status: 'on_the_way',
        pickupStatus: 'on_the_way',
      },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('on-the-way forward error', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'On-the-way failed' });
  }
});

// Vendor status update: pickup done
router.post('/pickup-done', async (req, res) => {
  try {
    const { vendor_id, request_id } = req.body;
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
    const url = process.env.CUSTOMER_BACKEND_PICKUP_DONE_URL;
    if (!url) return res.status(400).json({ error: 'Customer pickup-done URL not configured' });

    const enrich = await getVendorEnrichment(vendor_id);

    await forwardJson({
      url,
      payload: {
        vendor_id,
        vendorId: vendor_id,
        ...enrich,
        request_id,
        requestId: request_id,
        pickup_id: request_id,
        pickupId: request_id,
        status: 'pickup_done',
        pickup_status: 'pickup_done',
        pickupStatus: 'pickup_done',
      },
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('pickup-done forward error', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Pickup-done failed' });
  }
});

// Vendor marks a pickup as completed; forward completion to customer backend
router.post('/complete', async (req, res) => {
  try {
    const { vendor_id, request_id } = req.body;
    if (!vendor_id || !request_id) return res.status(400).json({ error: 'vendor_id and request_id required' });
    const url = process.env.CUSTOMER_BACKEND_COMPLETE_URL;
    if (!url) return res.status(400).json({ error: 'Customer complete URL not configured' });
    const enrich = await getVendorEnrichment(vendor_id);
    await forwardJson({
      url,
      payload: {
        vendor_id,
        vendorId: vendor_id,
        ...enrich,
        request_id,
        requestId: request_id,
        pickup_id: request_id,
        pickupId: request_id,
      },
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('complete forward error', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Complete failed' });
  }
});

// Vendor availability (Available/Not Available)
router.post('/availability', async (req, res) => {
  try {
    const { vendor_id, available } = req.body;
    if (!vendor_id) return res.status(400).json({ error: 'vendor_id required' });
    const url = process.env.CUSTOMER_BACKEND_AVAILABILITY_URL;
    if (!url) {
      // Still respond success so UI can operate locally.
      return res.json({ success: true, forwarded: false });
    }
    try {
      await forwardJson({ url, payload: { vendor_id, available: !!available } });
    } catch (forwardErr) {
      // The customer system does not implement availability (404/405) or is
      // briefly unreachable; the vendor's choice still applies in the app.
      if ([404, 405, 501, 502].includes(Number(forwardErr?.status))) {
        return res.json({ success: true, forwarded: false });
      }
      throw forwardErr;
    }
    return res.json({ success: true, forwarded: true });
  } catch (err) {
    console.error('availability forward error', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Availability update failed' });
  }
});

// The vendor's accepted (active) and finished (history) pickups, read from the
// customer system so they are correct on every device and after reloads.
router.get('/pickups', async (req, res) => {
  try {
    const vendor_id = req.vendorProfile?.vendor_id || req.query.vendor_id;
    if (!vendor_id) return res.status(400).json({ success: false, error: 'vendor_id required' });
    const result = await listVendorPickups(vendor_id);
    return res.json({ success: true, ...result });
  } catch (err) {
    console.error('vendor pickups error', err);
    return res.status(500).json({ success: false, error: 'Failed to load pickups' });
  }
});

router.get("/me", requireVendorSupabase, async (req, res) => {
  try {
    const { vendor_id, email, phone } = req.vendorProfile;

    const vendorRes = await pool.query(
      "SELECT id AS vendor_id, name AS vendor_name, vendor_type FROM vendors WHERE id = $1 LIMIT 1",
      [vendor_id]
    );

    if (vendorRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: "Vendor not found" });
    }

    return res.json({
      success: true,
      vendor: vendorRes.rows[0],
      profile: { vendor_id, email, phone, role: "vendor" },
    });
  } catch (err) {
    console.error("❌ vendor /me error:", err?.message || err);
    res.status(500).json({ success: false, error: "Failed to load vendor profile" });
  }
});

router.get("/ledger", requireVendorSupabase, async (req, res) => {
  try {
    const { company_id, godown_id } = req.query;
    const { vendor_id } = req.vendorProfile;

    if (!company_id || !godown_id) {
      return res.status(400).json({ success: false, error: "company_id and godown_id required" });
    }

    const vendorRes = await pool.query(
      "SELECT id AS vendor_id, name AS vendor_name, vendor_type FROM vendors WHERE id = $1 LIMIT 1",
      [vendor_id]
    );

    if (vendorRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: "Vendor not found" });
    }

    const vendor = vendorRes.rows[0];
    const vendorType = String(vendor.vendor_type || "").toLowerCase();

    if (vendorType === "feriwala") {
      const purchases = await pool.query(
        `
        SELECT 
          fr.date,
          'purchase' AS type,
          string_agg(
            fs.material || ' (' || fs.weight || 'kg × ₹' || fs.rate || ')',
            E'\n'
          ) AS description,
          fr.total_amount AS amount
        FROM feriwala_records fr
        JOIN feriwala_scraps fs ON fs.feriwala_id = fr.id
        WHERE fr.company_id = $1
          AND fr.godown_id = $2
          AND fr.vendor_id = $3
        GROUP BY fr.id, fr.date, fr.total_amount
        `,
        [company_id, godown_id, vendor_id]
      );

      const payments = await pool.query(
        `
        SELECT 
          fw.date,
          'payment' AS type,
          COALESCE(fw.note, 'Payment') AS description,
          fw.amount
        FROM feriwala_withdrawals fw
        WHERE fw.company_id = $1
          AND fw.godown_id = $2
          AND fw.vendor_id = $3
        `,
        [company_id, godown_id, vendor_id]
      );

      const merged = [...purchases.rows, ...payments.rows].sort(
        (a, b) => new Date(a.date) - new Date(b.date)
      );

      let runningBalance = 0;
      const ledger = merged.map((row) => {
        if (row.type === "purchase") runningBalance -= Number(row.amount);
        else runningBalance += Number(row.amount);

        return { ...row, balance: runningBalance };
      });

      return res.json({
        success: true,
        vendor,
        ledger,
        outstanding: runningBalance,
      });
    }

    if (vendorType === "kabadiwala") {
      const purchases = await pool.query(
        `
        SELECT
          kr.date,
          'purchase' AS type,
          string_agg(
            ks.material || ' (' || ks.weight || 'kg × ₹' || ks.rate || ')',
            E'\n'
          ) AS description,
          kr.total_amount AS amount
        FROM kabadiwala_records kr
        JOIN kabadiwala_scraps ks ON ks.kabadiwala_id = kr.id
        WHERE kr.company_id = $1
          AND kr.godown_id = $2
          AND kr.vendor_id = $3
        GROUP BY kr.id, kr.date, kr.total_amount
        `,
        [company_id, godown_id, vendor_id]
      );

      const payments = await pool.query(
        `
        SELECT
          p.date,
          'payment' AS type,
          COALESCE(NULLIF(p.note, ''), 'Payment') AS description,
          p.amount AS amount
        FROM kabadiwala_payments p
        JOIN kabadiwala_records kr ON kr.id = p.kabadiwala_id
        WHERE kr.company_id = $1
          AND kr.godown_id = $2
          AND kr.vendor_id = $3
        `,
        [company_id, godown_id, vendor_id]
      );

      const merged = [...purchases.rows, ...payments.rows].sort(
        (a, b) => new Date(a.date) - new Date(b.date)
      );

      let runningBalance = 0;
      const ledger = merged.map((row) => {
        if (row.type === "purchase") runningBalance -= Number(row.amount);
        else runningBalance += Number(row.amount);

        return { ...row, balance: runningBalance };
      });

      return res.json({
        success: true,
        vendor,
        ledger,
        outstanding: runningBalance,
      });
    }

    return res.status(400).json({
      success: false,
      error: `Unsupported vendor_type: ${vendor.vendor_type}`,
    });
  } catch (err) {
    console.error("❌ vendor /ledger error:", err?.message || err);
    res.status(500).json({ success: false, error: "Failed to load vendor ledger" });
  }
});

router.get("/rates", requireVendorSupabase, async (req, res) => {
  try {
    const { vendor_id } = req.vendorProfile;

    const result = await pool.query(
      `
      SELECT
        st.id AS scrap_type_id,
        st.material_type,
        COALESCE(vr.vendor_rate, st.global_rate) AS effective_rate
      FROM scrap_types st
      LEFT JOIN vendor_rates vr
        ON vr.scrap_type_id = st.id
       AND vr.vendor_id = $1
      ORDER BY st.material_type ASC
      `,
      [vendor_id]
    );

    const rates = result.rows.map((r) => ({
      scrap_type_id: r.scrap_type_id,
      material_type: r.material_type,
      effective_rate: r.effective_rate,
    }));

    res.json({ success: true, rates });
  } catch (err) {
    console.error("❌ vendor /rates error:", err?.message || err);
    res.status(500).json({ success: false, error: "Failed to load rates" });
  }
});

export default router;
