import express from "express";
import { requireAdminOrOwnerSupabase } from "../middleware/requireAdminOrOwnerSupabase.js";
import { getSupabaseAdminClient } from "../utils/supabaseClients.js";
import { pool } from "../config/db.js";

const router = express.Router();

async function writeAdminAudit({ adminUserId, action, targetTable = null, targetId = null, details = null }) {
  try {
    await pool.query(
      `
      INSERT INTO admin_audit (admin_user_id, action, target_table, target_id, details)
      VALUES ($1, $2, $3, $4, $5)
      `,
      [adminUserId, action, targetTable, targetId, details]
    );
  } catch (err) {
    // If audit table isn't created yet, don't block admin actions.
    if (err && err.code === "42P01") return;
    console.error("❌ admin audit insert failed:", err?.message || err);
  }
}

function normalizeEmail(value) {
  if (!value) return null;
  const email = String(value).trim().toLowerCase();
  return email || null;
}

function normalizePhone(value) {
  if (!value) return null;
  // Keep as string; Supabase expects E.164 in many cases, but your example uses 10-digit.
  const phone = String(value).trim();
  return phone || null;
}

router.post("/users", requireAdminOrOwnerSupabase, async (req, res) => {
  try {
    const role = String(req.body?.role || "").trim().toLowerCase();
    const email = normalizeEmail(req.body?.email);
    const phone = normalizePhone(req.body?.phone);
    const password = String(req.body?.password || "");
    const vendorId = req.body?.vendor_id ? String(req.body.vendor_id) : null;

    if (!password || password.length < 8) {
      return res.status(400).json({ success: false, error: "Password must be at least 8 characters" });
    }

    if (!email && !phone) {
      return res.status(400).json({ success: false, error: "Provide at least one of email or phone" });
    }

    if (!role || !["owner", "vendor", "admin"].includes(role)) {
      return res.status(400).json({ success: false, error: "Role must be 'owner', 'vendor', or 'admin'" });
    }

    if (role === "vendor" && !vendorId) {
      return res.status(400).json({ success: false, error: "vendor_id is required when role is 'vendor'" });
    }

    const supabaseAdmin = getSupabaseAdminClient();

    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: email || undefined,
      phone: phone || undefined,
      password,
      email_confirm: Boolean(email),
      phone_confirm: Boolean(phone),
    });

    if (error) {
      return res.status(400).json({ success: false, error: error.message });
    }

    const user = data?.user;
    if (!user?.id) {
      return res.status(500).json({ success: false, error: "Supabase did not return created user" });
    }

    const profilePayload = {
      id: user.id,
      email: email || null,
      phone: phone || null,
      role,
      ...(vendorId ? { vendor_id: vendorId } : {}),
    };

    const profileRes = await supabaseAdmin.from("profiles").insert(profilePayload);

    if (profileRes.error) {
      // Best-effort rollback so auth user isn't orphaned.
      await supabaseAdmin.auth.admin.deleteUser(user.id).catch(() => null);
      return res.status(400).json({ success: false, error: profileRes.error.message });
    }

    await writeAdminAudit({
      adminUserId: req.authUser?.id,
      action: "create_user",
      targetTable: "profiles",
      targetId: user.id,
      details: { created_role: role, email: email || null, phone: phone || null, vendor_id: vendorId },
    });

    return res.json({
      success: true,
      user: { id: user.id, email: user.email, phone: user.phone },
      profile: profilePayload,
    });
  } catch (err) {
    console.error("❌ admin create user error:", err?.message || err);
    res.status(500).json({ success: false, error: "Failed to create user" });
  }
});

router.get("/me", requireAdminOrOwnerSupabase, async (req, res) => {
  return res.json({
    success: true,
    user: {
      id: req.authUser?.id,
      email: req.authUser?.email || null,
      phone: req.authUser?.phone || null,
      role: req.authRole,
    },
  });
});

router.get("/profiles", requireAdminOrOwnerSupabase, async (req, res) => {
  try {
    const limitRaw = Number(req.query?.limit || 200);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, limitRaw)) : 200;

    const result = await pool.query(
      `
      SELECT
        p.id,
        p.email,
        p.phone,
        p.role,
        p.vendor_id,
        v.name AS vendor_name,
        v.vendor_type
      FROM profiles p
      LEFT JOIN vendors v ON v.id = p.vendor_id
      ORDER BY p.role ASC, p.email NULLS LAST, p.phone NULLS LAST
      LIMIT $1
      `,
      [limit]
    );

    return res.json({ success: true, profiles: result.rows });
  } catch (err) {
    console.error("❌ admin /profiles error:", err?.message || err);
    return res.status(500).json({ success: false, error: "Failed to load profiles" });
  }
});

router.get("/vendors", requireAdminOrOwnerSupabase, async (req, res) => {
  try {
    const result = await pool.query(
      `
      SELECT id AS vendor_id, name AS vendor_name, vendor_type
      FROM vendors
      ORDER BY name ASC
      LIMIT 1000
      `
    );

    return res.json({ success: true, vendors: result.rows });
  } catch (err) {
    console.error("❌ admin /vendors error:", err?.message || err);
    return res.status(500).json({ success: false, error: "Failed to load vendors" });
  }
});

router.get("/audit", requireAdminOrOwnerSupabase, async (req, res) => {
  try {
    const limitRaw = Number(req.query?.limit || 100);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, limitRaw)) : 100;

    const result = await pool.query(
      `
      SELECT
        id,
        admin_user_id,
        action,
        target_table,
        target_id,
        details,
        created_at
      FROM admin_audit
      ORDER BY created_at DESC
      LIMIT $1
      `,
      [limit]
    );

    return res.json({ success: true, audit: result.rows });
  } catch (err) {
    // If table doesn't exist yet, return empty list so portal still works.
    if (err && err.code === "42P01") {
      return res.json({ success: true, audit: [] });
    }

    console.error("❌ admin /audit error:", err?.message || err);
    return res.status(500).json({ success: false, error: "Failed to load audit log" });
  }
});

export default router;
