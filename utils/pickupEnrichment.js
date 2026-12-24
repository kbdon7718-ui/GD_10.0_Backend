// Best-effort enrichment for pickup offers / requests.
//
// The customer system sends offers whose shape varies (scrap type as an id,
// quantity inside `pickup_items`, no customer name, ...). The vendor UI needs a
// readable scrap type, an estimated weight and a customer name (or e-mail).
// Everything here is best effort: a failure must never block an offer, so every
// public function swallows errors and returns what it could resolve.

import { pool } from "../config/db.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_CACHE_TTL_MS = 5 * 60 * 1000;
const CUSTOMER_TIMEOUT_MS = 4000;

let scrapNameCache = { at: 0, map: new Map() };

export function isOpaqueId(value) {
  if (typeof value !== "string") return false;
  const v = value.trim();
  return UUID_RE.test(v) || /^[0-9a-f]{24,}$/i.test(v);
}

function hasText(value) {
  return value != null && String(value).trim() !== "";
}

function firstText(...values) {
  for (const v of values) {
    if (hasText(v) && typeof v !== "object") return String(v).trim();
  }
  return "";
}

function toNumber(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function getFetch() {
  if (typeof fetch === "function") return fetch;
  const mod = await import("node-fetch");
  return mod.default || mod;
}

/**
 * Older dispatchers send only a text summary such as "Newspaper: 8, Plastic".
 * Turn it into items so the vendor still sees scrap names and weight.
 */
export function parseScrapSummary(summary) {
  if (typeof summary !== "string" || !summary.trim()) return [];
  return summary
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = part.match(/^(.*?)(?:\s*:\s*([\d.]+)\s*(?:kg)?)?$/i);
      const name = (match?.[1] || part).trim();
      const qty = match?.[2] != null ? Number(match[2]) : null;
      return { scrap_type_name: name, estimated_quantity: Number.isFinite(qty) ? qty : null };
    })
    .filter((item) => item.scrap_type_name && !/^unknown$/i.test(item.scrap_type_name));
}

function customerConfig() {
  const url = process.env.CUSTOMER_SUPABASE_URL;
  // A service-role key lets the lookup read customer profiles through RLS;
  // the publishable key still works for public tables such as scrap_types.
  const key = process.env.CUSTOMER_SUPABASE_SERVICE_ROLE_KEY || process.env.CUSTOMER_SUPABASE_KEY;
  if (!url || !key) return null;
  return { base: String(url).replace(/\/+$/, ""), key };
}

async function customerGet(path) {
  const cfg = customerConfig();
  if (!cfg) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CUSTOMER_TIMEOUT_MS);
  try {
    const _fetch = await getFetch();
    const res = await _fetch(`${cfg.base}${path}`, {
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function scrapRowName(row) {
  return firstText(row?.material_type, row?.name, row?.scrap_type, row?.scrap_name, row?.title, row?.label);
}

/** id -> readable scrap name, from the local scrap_types table and the customer system. */
export async function loadScrapNames({ force = false } = {}) {
  if (!force && Date.now() - scrapNameCache.at < NAME_CACHE_TTL_MS) return scrapNameCache.map;

  const map = new Map();
  try {
    const local = await pool.query("SELECT id, material_type FROM scrap_types");
    for (const row of local.rows) {
      if (row?.id && row?.material_type) map.set(String(row.id).toLowerCase(), String(row.material_type));
    }
  } catch (_e) {
    // local table is optional for this lookup
  }

  const remote = await customerGet("/rest/v1/scrap_types?select=*&limit=500");
  if (Array.isArray(remote)) {
    for (const row of remote) {
      const name = scrapRowName(row);
      if (row?.id && name) map.set(String(row.id).toLowerCase(), name);
    }
  }

  scrapNameCache = { at: Date.now(), map };
  return map;
}

export function resolveScrapName(value, names) {
  const text = firstText(value);
  if (!text) return "";
  if (!isOpaqueId(text)) return text;
  return names?.get(text.toLowerCase()) || "";
}

const ITEM_KEYS = ["pickup_items", "pickupItems", "items", "scrap_items", "scrapItems", "scraps", "scrap_types", "scrapTypes"];

function pickItems(source) {
  if (!source || typeof source !== "object") return [];
  for (const key of ITEM_KEYS) {
    if (Array.isArray(source[key]) && source[key].length) return source[key];
  }
  return [];
}

/** Collapse a list of items into { names: string[], quantity: number|null }. */
export function summarizeItems(items, names) {
  const labels = [];
  let total = 0;
  let hasQty = false;

  for (const item of Array.isArray(items) ? items : []) {
    if (item == null) continue;
    if (typeof item !== "object") {
      const label = resolveScrapName(item, names);
      if (label) labels.push(label);
      continue;
    }

    const nested = item.scrap_types || item.scrap_type || item.scrapType;
    const label =
      resolveScrapName(
        firstText(
          item.scrap_type_name,
          item.scrapTypeName,
          item.material_type,
          item.material,
          item.scrap_name,
          item.name,
          typeof nested === "object" ? scrapRowName(nested) : "",
          typeof nested === "string" ? nested : "",
          item.scrap_type_id,
          item.scrapTypeId
        ),
        names
      );
    if (label) labels.push(label);

    const qty = toNumber(
      item.estimated_quantity ?? item.estimated_qty ?? item.estimated_weight ?? item.estimatedWeight ?? item.weight ?? item.quantity ?? item.qty
    );
    if (qty != null) {
      total += qty;
      hasQty = true;
    }
  }

  return { names: [...new Set(labels)], quantity: hasQty ? total : null };
}

async function fetchCustomerPickup(requestId) {
  if (!requestId) return null;
  const id = encodeURIComponent(String(requestId));
  const rows = await customerGet(`/rest/v1/pickups?id=eq.${id}&select=*,pickup_items(*)&limit=1`);
  if (Array.isArray(rows) && rows[0]) return rows[0];
  // Some customer schemas keep the public id in request_id.
  const alt = await customerGet(`/rest/v1/pickups?request_id=eq.${id}&select=*,pickup_items(*)&limit=1`);
  return Array.isArray(alt) && alt[0] ? alt[0] : null;
}

function profileName(row) {
  if (!row || typeof row !== "object") return "";
  const joined = [row.first_name, row.last_name].filter(hasText).join(" ");
  return firstText(row.full_name, row.name, row.display_name, row.customer_name, joined);
}

/** { name, email, phone } for a customer id; empty strings when unknown. */
export async function fetchCustomerProfile(customerId) {
  const result = { name: "", email: "", phone: "" };
  if (!customerId) return result;
  const id = encodeURIComponent(String(customerId));

  for (const table of ["profiles", "customers", "users"]) {
    const rows = await customerGet(`/rest/v1/${table}?id=eq.${id}&select=*&limit=1`);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) continue;
    result.name = result.name || profileName(row);
    result.email = result.email || firstText(row.email, row.mail);
    result.phone = result.phone || firstText(row.phone, row.mobile, row.phone_number);
    if (result.name && result.email) break;
  }

  if (!result.email || !result.name) {
    const authUser = await customerGet(`/auth/v1/admin/users/${id}`);
    if (authUser && typeof authUser === "object") {
      result.email = result.email || firstText(authUser.email);
      result.phone = result.phone || firstText(authUser.phone);
      const meta = authUser.user_metadata || {};
      result.name = result.name || firstText(meta.full_name, meta.name);
    }
  }

  return result;
}

function customerIdOf(...sources) {
  for (const s of sources) {
    if (!s || typeof s !== "object") continue;
    const id = firstText(s.customer_id, s.customerId, s.user_id, s.userId, s.profile_id, s.requester_id, s.created_by);
    if (id) return id;
  }
  return "";
}

/**
 * Return a copy of `offer` with readable scrap_type, estimated quantity,
 * customer name/e-mail and address filled in whenever they can be resolved.
 */
export async function normalizeOffer(offer) {
  const base = offer && typeof offer === "object" ? { ...offer } : {};
  try {
    const names = await loadScrapNames();

    const apply = (source) => {
      let items = pickItems(source);
      if (!items.length) items = parseScrapSummary(source?.scrap_summary || source?.scrapSummary);
      const summary = summarizeItems(items, names);
      return summary;
    };

    // 1. what the offer already carries
    let summary = apply(base);
    let scrapLabel = resolveScrapName(firstText(base.scrap_type_name, base.scrapTypeName, base.scrap_type, base.scrapType), names);
    let quantity = toNumber(
      base.estimated_quantity ?? base.estimated_qty ?? base.estimated_weight ?? base.estimatedWeight ?? base.weight ?? base.quantity
    );
    let customerName = firstText(base.customer_name, base.customerName, base.customer?.name, base.customer?.full_name);
    let customerEmail = firstText(base.customer_email, base.customerEmail, base.customer?.email);
    let customerPhone = firstText(base.customer_phone, base.customerPhone, base.customer?.phone);
    let address = firstText(base.address, base.pickup_address, base.areaLabel, base.locationLabel);
    let customerId = customerIdOf(base, base.customer);

    if (!scrapLabel && summary.names.length) scrapLabel = summary.names.join(", ");
    if (quantity == null && summary.quantity != null) quantity = summary.quantity;

    // 2. look the request up in the customer system when something is missing
    const requestId = firstText(base.request_id, base.requestId, base.pickup_id, base.pickupId, base.id);
    const needsPickup = !scrapLabel || quantity == null || (!customerName && !customerEmail) || !address;
    if (needsPickup && requestId) {
      const pickup = await fetchCustomerPickup(requestId);
      if (pickup) {
        summary = apply(pickup);
        if (!scrapLabel) {
          scrapLabel = summary.names.join(", ") ||
            resolveScrapName(firstText(pickup.scrap_type_name, pickup.scrap_type, pickup.scrapType), names);
        }
        if (quantity == null) {
          quantity = summary.quantity ?? toNumber(pickup.estimated_quantity ?? pickup.estimated_weight ?? pickup.weight);
        }
        if (!customerName) customerName = firstText(pickup.customer_name, pickup.name, pickup.full_name);
        if (!customerEmail) customerEmail = firstText(pickup.customer_email, pickup.email);
        if (!customerPhone) customerPhone = firstText(pickup.customer_phone, pickup.phone, pickup.contact_phone);
        if (!address) {
          address = firstText(
            pickup.address,
            pickup.pickup_address,
            pickup.address_line,
            pickup.location_address,
            pickup.formatted_address
          );
        }
        customerId = customerId || customerIdOf(pickup);
        if (base.latitude == null && base.lat == null && pickup.latitude != null) base.latitude = pickup.latitude;
        if (base.longitude == null && base.lng == null && pickup.longitude != null) base.longitude = pickup.longitude;
      }
    }

    // 3. customer profile (name, then e-mail as the display fallback)
    if ((!customerName || !customerEmail) && customerId) {
      const profile = await fetchCustomerProfile(customerId);
      customerName = customerName || profile.name;
      customerEmail = customerEmail || profile.email;
      customerPhone = customerPhone || profile.phone;
    }

    if (scrapLabel) {
      base.scrap_type = scrapLabel;
      base.scrap_types = scrapLabel.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (isOpaqueId(firstText(base.scrap_type))) {
      delete base.scrap_type;
    }
    if (quantity != null) {
      base.estimated_quantity = quantity;
      base.estimated_weight = quantity;
    }
    if (customerName) base.customer_name = customerName;
    if (customerEmail) base.customer_email = customerEmail;
    if (customerPhone) base.customer_phone = customerPhone;
    if (address) base.address = address;
  } catch (_e) {
    // Enrichment is optional; return whatever the offer already had.
  }
  return base;
}

export { firstText, toNumber, pickItems };

// ---------------------------------------------------------------------------
// Vendor's own pickups (source of truth: the customer system)
// ---------------------------------------------------------------------------

const STATUS_MAP = {
  ASSIGNED: "assigned",
  ON_THE_WAY: "on_the_way",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
};

function toVendorPickup(row, profile) {
  const items = Array.isArray(row?.pickup_items) ? row.pickup_items : [];
  const names = [...new Set(items.map((it) => firstText(it?.scrap_types?.name)).filter(Boolean))];
  const qtys = items.map((it) => toNumber(it?.estimated_quantity)).filter((n) => n != null);
  return {
    request_id: String(row.id),
    status: STATUS_MAP[String(row.status || "").toUpperCase()] || String(row.status || "").toLowerCase(),
    scrap_type: names.join(", ") || null,
    scrap_types: names,
    pickup_items: items.map((it) => ({
      scrap_type_name: firstText(it?.scrap_types?.name) || null,
      estimated_quantity: toNumber(it?.estimated_quantity),
      actual_weight: toNumber(it?.actual_weight),
    })),
    estimated_quantity: qtys.length ? qtys.reduce((a, b) => a + b, 0) : null,
    customer_name: profileName(profile) || null,
    customer_email: firstText(profile?.email) || null,
    customer_phone: firstText(profile?.phone) || null,
    address: firstText(row.address) || null,
    time_slot: firstText(row.time_slot) || null,
    latitude: toNumber(row.latitude),
    longitude: toNumber(row.longitude),
    created_at: row.created_at || null,
    completed_at: row.completed_at || null,
    cancelled_at: row.cancelled_at || null,
    cancel_reason: firstText(row.cancel_reason, row.cancel_note) || null,
    expected_amount: toNumber(row.expected_amount),
    agreed_amount: toNumber(row.agreed_amount),
    photos: [],
  };
}

// Customer reference photos for the given pickups: pickup id -> signed URLs.
// Photos live in a private bucket of the customer project; links expire.
async function signedPickupPhotos(pickupIds, expiresIn = 3600) {
  const out = new Map();
  const cfg = customerConfig();
  const ids = [...new Set((pickupIds || []).filter(Boolean).map(String))];
  if (!cfg || !ids.length) return out;
  const list = ids.map((id) => encodeURIComponent(id)).join(",");
  const rows = await customerGet(
    `/rest/v1/pickup_media?pickup_id=in.(${list})&select=pickup_id,storage_path,created_at&order=created_at.asc`
  );
  if (!Array.isArray(rows) || !rows.length) return out;
  try {
    const _fetch = await getFetch();
    const res = await _fetch(`${cfg.base}/storage/v1/object/sign/pickup-media`, {
      method: "POST",
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn, paths: rows.map((r) => r.storage_path) }),
    });
    if (!res.ok) return out;
    const signed = await res.json();
    const urlByPath = new Map(
      (Array.isArray(signed) ? signed : [])
        .filter((s) => s?.signedURL && s?.path)
        .map((s) => [s.path, `${cfg.base}/storage/v1${s.signedURL}`])
    );
    for (const r of rows) {
      const url = urlByPath.get(r.storage_path);
      if (!url) continue;
      const key = String(r.pickup_id);
      out.set(key, [...(out.get(key) || []), url]);
    }
  } catch (_e) {
    // Photos are optional; the pickup still shows without them.
  }
  return out;
}

/**
 * Pickups assigned to this vendor in the customer system.
 * Returns { active, history, available } where `available` is false when the
 * customer project cannot be read (missing service-role key / unreachable).
 */
export async function listVendorPickups(vendorId, { historyLimit = 50 } = {}) {
  const empty = { active: [], history: [], available: false };
  if (!vendorId || !customerConfig()) return empty;
  const ref = encodeURIComponent(String(vendorId));
  const select = encodeURIComponent("*,pickup_items(estimated_quantity,actual_weight,scrap_types(name))");

  let [activeRows, historyRows] = await Promise.all([
    customerGet(`/rest/v1/pickups?assigned_vendor_ref=eq.${ref}&status=in.(ASSIGNED,ON_THE_WAY)&select=${select}&order=created_at.desc&limit=100`),
    customerGet(`/rest/v1/pickups?assigned_vendor_ref=eq.${ref}&status=in.(COMPLETED,CANCELLED)&select=${select}&order=created_at.desc&limit=${Number(historyLimit) || 50}`),
  ]);
  // Databases without the ON_THE_WAY status reject the whole filter.
  if (!Array.isArray(activeRows)) {
    activeRows = await customerGet(`/rest/v1/pickups?assigned_vendor_ref=eq.${ref}&status=eq.ASSIGNED&select=${select}&order=created_at.desc&limit=100`);
  }
  if (!Array.isArray(activeRows) || !Array.isArray(historyRows)) return empty;

  const customerIds = [...new Set([...activeRows, ...historyRows].map((r) => r.customer_id).filter(Boolean))];
  const profiles = new Map();
  if (customerIds.length) {
    const ids = customerIds.map((id) => encodeURIComponent(String(id))).join(",");
    const rows = await customerGet(`/rest/v1/profiles?id=in.(${ids})&select=id,full_name,email,phone`);
    for (const p of Array.isArray(rows) ? rows : []) profiles.set(String(p.id), p);
  }

  const photos = await signedPickupPhotos(activeRows.map((r) => r.id));
  const map = (rows) =>
    rows.map((r) => {
      const pickup = toVendorPickup(r, profiles.get(String(r.customer_id)));
      pickup.photos = photos.get(String(r.id)) || [];
      return pickup;
    });
  return { active: map(activeRows), history: map(historyRows), available: true };
}
