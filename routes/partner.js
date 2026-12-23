// Vendor self-service sign-up and staff review.
//
//   POST /api/partner/apply                          public  - submit an application
//   GET  /api/partner/application                    bearer  - applicant sees own status
//   GET  /api/partner/applications                   staff   - list (ScrapCo admin panel)
//   POST /api/partner/applications/:id/approve       staff   - create vendor + profile
//   POST /api/partner/applications/:id/reject        staff   - reject with a reason
//
// "staff" = request carries x-partner-admin-key matching PARTNER_ADMIN_SECRET.
// The ScrapCo admin backend sends it after verifying the admin's own login.

import express from "express";
import { timingSafeEqual } from "crypto";

import { pool } from "../config/db.js";
import { getSupabaseAdminClient, getSupabasePublicClient } from "../utils/supabaseClients.js";
import { isMailConfigured, renderEmail, sendMail } from "../utils/mailer.js";

const router = express.Router();

const VENDOR_TYPES = new Set(["kabadiwala", "feriwala"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const portalUrl = () => String(process.env.VENDOR_PORTAL_URL || "").replace(/\/+$/, "") || null;

function clean(value, max = 120) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Indian mobile -> 10 digits, or null. */
function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  const local =
    digits.length === 12 && digits.startsWith("91") ? digits.slice(2)
      : digits.length === 11 && digits.startsWith("0") ? digits.slice(1)
        : digits;
  return /^[6-9]\d{9}$/.test(local) ? local : null;
}

function publicApplication(row) {
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    business_name: row.business_name,
    phone: row.phone,
    vendor_type: row.vendor_type,
    city: row.city,
    area: row.area,
    status: row.status,
    rejection_reason: row.rejection_reason,
    reviewed_by: row.reviewed_by,
    reviewed_at: row.reviewed_at,
    decision_email_sent_at: row.decision_email_sent_at,
    created_at: row.created_at,
  };
}

// --- simple per-IP throttle for the public endpoint -------------------------
const applyHits = new Map();
function tooManyApplies(ip) {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const hits = (applyHits.get(ip) || []).filter((t) => now - t < windowMs);
  hits.push(now);
  applyHits.set(ip, hits);
  return hits.length > 5;
}

// --- staff guard ---------------------------------------------------------------
function requireStaff(req, res, next) {
  const secret = String(process.env.PARTNER_ADMIN_SECRET || "");
  if (secret.length < 16) {
    return res.status(503).json({ success: false, error: "Vendor review is not configured on the server (PARTNER_ADMIN_SECRET)." });
  }
  const got = Buffer.from(String(req.headers["x-partner-admin-key"] || ""));
  const want = Buffer.from(secret);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    return res.status(401).json({ success: false, error: "Not allowed" });
  }
  req.reviewer = clean(req.headers["x-reviewer"] || req.body?.reviewer || "ScrapCo staff", 120);
  next();
}

// --- e-mails -------------------------------------------------------------------
function receivedEmail(app) {
  const name = app.full_name.split(" ")[0];
  return {
    subject: "We received your ScrapCo vendor application",
    text: `Hi ${name},\n\nThanks for applying to become a ScrapCo pickup partner. Our team will review your details and e-mail you as soon as your account is approved. This usually takes less than a day.\n\nScrapCo`,
    html: renderEmail({
      heading: "Thanks for applying",
      paragraphs: [
        `Hi ${name},`,
        "Thanks for applying to become a ScrapCo pickup partner. Our team will review your details and e-mail you as soon as your account is approved.",
        "This usually takes less than a day. You do not need to do anything else for now.",
      ],
    }),
  };
}

function approvedEmail(app) {
  const name = app.full_name.split(" ")[0];
  const url = portalUrl();
  return {
    subject: "Your ScrapCo vendor account is approved",
    text: `Hi ${name},\n\nGood news: your vendor account is approved. Sign in with ${app.email} and the password you chose${url ? ` at ${url}` : ""}.\n\nKeep the portal open with location turned on to receive pickup requests near you.\n\nScrapCo`,
    html: renderEmail({
      heading: "Your account is approved",
      paragraphs: [
        `Hi ${name},`,
        `Good news: your vendor account is approved. Sign in with ${app.email} and the password you chose when applying.`,
        "Keep the portal open with location turned on to receive pickup requests near you.",
      ],
      button: url ? { label: "Open the vendor portal", url } : null,
    }),
  };
}

function rejectedEmail(app, reason) {
  const name = app.full_name.split(" ")[0];
  return {
    subject: "Update on your ScrapCo vendor application",
    text: `Hi ${name},\n\nThank you for your interest in ScrapCo. We are not able to approve your vendor application right now.${reason ? `\n\nReason: ${reason}` : ""}\n\nIf you think this is a mistake, reply to this e-mail.\n\nScrapCo`,
    html: renderEmail({
      heading: "Update on your application",
      paragraphs: [
        `Hi ${name},`,
        "Thank you for your interest in ScrapCo. We are not able to approve your vendor application right now.",
        ...(reason ? [`Reason: ${reason}`] : []),
        "If you think this is a mistake, simply reply to this e-mail.",
      ],
    }),
  };
}

async function notifyStaff(app) {
  const to = process.env.PARTNER_NOTIFY_EMAIL;
  if (!to) return;
  await sendMail({
    to,
    subject: `New vendor application: ${app.full_name} (${app.city})`,
    text: `${app.full_name}${app.business_name ? ` (${app.business_name})` : ""}\n${app.vendor_type}, ${app.city}${app.area ? `, ${app.area}` : ""}\n${app.phone} / ${app.email}\n\nReview it in the ScrapCo admin panel under Vendor applications.`,
  });
}

// --- public: apply ------------------------------------------------------------------
router.post("/apply", async (req, res) => {
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  if (tooManyApplies(ip)) {
    return res.status(429).json({ success: false, error: "Too many attempts. Please try again in an hour." });
  }

  const body = req.body || {};
  const email = clean(body.email, 160).toLowerCase();
  const password = String(body.password || "");
  const fullName = clean(body.full_name, 80);
  const businessName = clean(body.business_name, 80) || null;
  const phone = normalizePhone(body.phone);
  const vendorType = clean(body.vendor_type, 20).toLowerCase();
  const city = clean(body.city, 60);
  const area = clean(body.area, 120) || null;

  const errors = {};
  if (fullName.length < 2) errors.full_name = "Enter your full name.";
  if (!phone) errors.phone = "Enter a valid 10-digit mobile number.";
  if (!EMAIL_RE.test(email)) errors.email = "Enter a valid email address.";
  if (password.length < 8) errors.password = "Password must be at least 8 characters.";
  if (!VENDOR_TYPES.has(vendorType)) errors.vendor_type = "Choose how you work.";
  if (city.length < 2) errors.city = "Choose your city.";
  if (Object.keys(errors).length) {
    return res.status(400).json({ success: false, error: Object.values(errors)[0], fields: errors });
  }

  try {
    const existing = await pool.query("SELECT status FROM vendor_applications WHERE lower(email) = $1 LIMIT 1", [email]);
    if (existing.rowCount) {
      return res.status(409).json({
        success: false,
        error: "An application with this email already exists. Sign in to see its status.",
      });
    }

    const admin = getSupabaseAdminClient();
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, signup: "vendor_application" },
    });
    if (createError || !created?.user?.id) {
      const msg = String(createError?.message || "");
      if (/already (been )?registered|already exists/i.test(msg)) {
        return res.status(409).json({ success: false, error: "This email already has an account. Sign in instead." });
      }
      console.error("vendor apply: createUser failed", msg);
      return res.status(500).json({ success: false, error: "Could not create your account. Please try again." });
    }

    let row;
    try {
      const inserted = await pool.query(
        `INSERT INTO vendor_applications (auth_user_id, email, full_name, business_name, phone, vendor_type, city, area)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [created.user.id, email, fullName, businessName, phone, vendorType, city, area]
      );
      row = inserted.rows[0];
    } catch (dbErr) {
      // Do not leave a login behind without an application.
      await admin.auth.admin.deleteUser(created.user.id).catch(() => null);
      throw dbErr;
    }

    // E-mails are best effort; the application is already saved.
    const mail = receivedEmail(row);
    sendMail({ to: row.email, ...mail }).catch(() => null);
    notifyStaff(row).catch(() => null);

    return res.status(201).json({ success: true, application: { status: row.status, email: row.email } });
  } catch (err) {
    console.error("vendor apply failed", err?.message || err);
    return res.status(500).json({ success: false, error: "Could not submit your application. Please try again." });
  }
});

// --- applicant: own status ------------------------------------------------------------
router.get("/application", async (req, res) => {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ success: false, error: "Missing Bearer token" });

    const { data, error } = await getSupabasePublicClient().auth.getUser(token);
    if (error || !data?.user?.id) return res.status(401).json({ success: false, error: "Invalid or expired token" });

    const result = await pool.query(
      "SELECT status, full_name, email, rejection_reason, created_at, reviewed_at FROM vendor_applications WHERE auth_user_id = $1 LIMIT 1",
      [data.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ success: false, error: "No application found" });
    return res.json({ success: true, application: result.rows[0] });
  } catch (err) {
    console.error("vendor application status failed", err?.message || err);
    return res.status(500).json({ success: false, error: "Could not load your application" });
  }
});

// --- staff: list -------------------------------------------------------------------------
router.get("/applications", requireStaff, async (req, res) => {
  try {
    const status = clean(req.query.status, 20).toLowerCase();
    const params = [];
    let where = "";
    if (["pending", "approved", "rejected"].includes(status)) {
      params.push(status);
      where = "WHERE status = $1";
    }
    const result = await pool.query(
      `SELECT * FROM vendor_applications ${where}
       ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 300`,
      params
    );
    const counts = await pool.query("SELECT status, count(*)::int AS n FROM vendor_applications GROUP BY status");
    return res.json({
      success: true,
      applications: result.rows.map(publicApplication),
      counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])),
      emailConfigured: isMailConfigured(),
    });
  } catch (err) {
    console.error("list vendor applications failed", err?.message || err);
    return res.status(500).json({ success: false, error: "Could not load applications" });
  }
});

// --- staff: approve ----------------------------------------------------------------------
router.post("/applications/:id/approve", requireStaff, async (req, res) => {
  const client = await pool.connect();
  let row;
  try {
    await client.query("BEGIN");
    const locked = await client.query("SELECT * FROM vendor_applications WHERE id = $1 FOR UPDATE", [req.params.id]);
    if (!locked.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, error: "Application not found" });
    }
    const app = locked.rows[0];
    if (app.status !== "pending") {
      await client.query("ROLLBACK");
      return res.status(409).json({ success: false, error: `This application is already ${app.status}.` });
    }

    const vendorName = app.business_name ? `${app.full_name} (${app.business_name})` : app.full_name;
    const vendor = await client.query(
      "INSERT INTO vendors (name, vendor_type) VALUES ($1, $2) RETURNING id",
      [vendorName, app.vendor_type]
    );
    const vendorId = vendor.rows[0].id;

    await client.query(
      `INSERT INTO profiles (id, email, phone, role, vendor_id)
       VALUES ($1, $2, $3, 'vendor', $4)
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, phone = EXCLUDED.phone, role = 'vendor', vendor_id = EXCLUDED.vendor_id, godown_id = NULL`,
      [app.auth_user_id, app.email, app.phone, vendorId]
    );

    const updated = await client.query(
      `UPDATE vendor_applications
         SET status = 'approved', vendor_id = $2, reviewed_by = $3, reviewed_at = now(), rejection_reason = NULL, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [app.id, vendorId, req.reviewer]
    );
    row = updated.rows[0];
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => null);
    console.error("approve vendor application failed", err?.message || err);
    return res.status(500).json({ success: false, error: "Could not approve the application" });
  } finally {
    client.release();
  }

  const mail = await sendMail({ to: row.email, ...approvedEmail(row) });
  if (mail.sent) {
    const stamped = await pool.query(
      "UPDATE vendor_applications SET decision_email_sent_at = now() WHERE id = $1 RETURNING *",
      [row.id]
    );
    row = stamped.rows[0] || row;
  }
  return res.json({ success: true, application: publicApplication(row), emailSent: mail.sent });
});

// --- staff: reject -----------------------------------------------------------------------
router.post("/applications/:id/reject", requireStaff, async (req, res) => {
  const reason = clean(req.body?.reason, 300);
  if (reason.length < 3) return res.status(400).json({ success: false, error: "Write a short reason for the applicant." });

  try {
    const result = await pool.query(
      `UPDATE vendor_applications
         SET status = 'rejected', rejection_reason = $2, reviewed_by = $3, reviewed_at = now(), updated_at = now()
       WHERE id = $1 AND status = 'pending' RETURNING *`,
      [req.params.id, reason, req.reviewer]
    );
    if (!result.rowCount) {
      const exists = await pool.query("SELECT status FROM vendor_applications WHERE id = $1", [req.params.id]);
      if (!exists.rowCount) return res.status(404).json({ success: false, error: "Application not found" });
      return res.status(409).json({ success: false, error: `This application is already ${exists.rows[0].status}.` });
    }
    let row = result.rows[0];
    const mail = await sendMail({ to: row.email, ...rejectedEmail(row, reason) });
    if (mail.sent) {
      const stamped = await pool.query(
        "UPDATE vendor_applications SET decision_email_sent_at = now() WHERE id = $1 RETURNING *",
        [row.id]
      );
      row = stamped.rows[0] || row;
    }
    return res.json({ success: true, application: publicApplication(row), emailSent: mail.sent });
  } catch (err) {
    console.error("reject vendor application failed", err?.message || err);
    return res.status(500).json({ success: false, error: "Could not reject the application" });
  }
});

export default router;
