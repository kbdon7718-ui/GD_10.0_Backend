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

function normalizeRoleForDb(inputRole) {
  const role = String(inputRole || "").trim().toLowerCase();
  if (!role) return null;

  // Your DB constraint example allows: godam, vendor, admin.
  // The app historically used owner/manager. Map those to 'godam' for compatibility.
  if (role === "owner" || role === "manager") return "godam";
  if (role === "godam" || role === "vendor" || role === "admin") return role;
  return null;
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

async function defaultGodownId() {
  const result = await pool.query("SELECT id FROM godowns ORDER BY created_at ASC LIMIT 1");
  return result.rows?.[0]?.id || null;
}

router.post("/users", requireAdminOrOwnerSupabase, async (req, res) => {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(500).json({
        success: false,
        error: "Server misconfigured: SUPABASE_SERVICE_ROLE_KEY is missing. Required for creating users.",
      });
    }

    const role = normalizeRoleForDb(req.body?.role);
    const email = normalizeEmail(req.body?.email);
    const phone = normalizePhone(req.body?.phone);
    const password = String(req.body?.password || "");
    const vendorId = req.body?.vendor_id ? String(req.body.vendor_id) : null;
    // Owners and managers always belong to a godown; use the default one when none is given.
    const godownId = role === "godam"
      ? (req.body?.godown_id ? String(req.body.godown_id) : await defaultGodownId())
      : null;

    if (!password || password.length < 8) {
      return res.status(400).json({ success: false, error: "Password must be at least 8 characters" });
    }

    if (!email) {
      return res.status(400).json({ success: false, error: "Email address is required" });
    }

    if (!role) {
      return res.status(400).json({ success: false, error: "Role must be 'godam', 'vendor', or 'admin'" });
    }

    if (role === "vendor" && !vendorId) {
      return res.status(400).json({ success: false, error: "vendor_id is required when role is 'vendor'" });
    }

    if (role !== "vendor" && vendorId) {
      return res.status(400).json({ success: false, error: "vendor_id is only allowed for role 'vendor'" });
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
      ...(godownId ? { godown_id: godownId } : {}),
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
      details: { created_role: role, email: email || null, phone: phone || null, vendor_id: vendorId, godown_id: godownId },
    });

    return res.json({
      success: true,
      user: { id: user.id, email: user.email, phone: user.phone },
      profile: profilePayload,
    });
  } catch (err) {
    console.error("❌ admin create user error:", err?.message || err);
    res.status(500).json({ success: false, error: err?.message || "Failed to create user" });
  }
});

router.patch("/users/:id", requireAdminOrOwnerSupabase, async (req, res) => {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(500).json({
        success: false,
        error: "Server misconfigured: SUPABASE_SERVICE_ROLE_KEY is missing. Required for updating users.",
      });
    }

    const userId = String(req.params.id || "").trim();
    if (!userId) return res.status(400).json({ success: false, error: "Missing user id" });

    const roleIncoming = req.body?.role;
    const emailIncoming = req.body?.email;
    const phoneIncoming = req.body?.phone;
    const passwordIncoming = req.body?.password;
    const vendorIncoming = req.body?.vendor_id;
    const godownIncoming = req.body?.godown_id;

    // Load current profile to validate constraints before update
    const currentRes = await pool.query(
      `SELECT id, email, phone, role, vendor_id, godown_id FROM profiles WHERE id = $1 LIMIT 1`,
      [userId]
    );
    const current = currentRes.rows?.[0];
    if (!current) return res.status(404).json({ success: false, error: "Profile not found" });

    const nextRole = roleIncoming !== undefined ? normalizeRoleForDb(roleIncoming) : String(current.role || "");
    if (!nextRole) return res.status(400).json({ success: false, error: "Invalid role" });

    // Do not allow clearing to null via empty string; treat empty as "no change".
    const nextEmail = emailIncoming !== undefined ? (normalizeEmail(emailIncoming) || current.email) : current.email;
    const nextPhone = phoneIncoming !== undefined ? (normalizePhone(phoneIncoming) || current.phone) : current.phone;

    if (!nextEmail) {
      return res.status(400).json({ success: false, error: "Email address is required" });
    }

    let nextVendorId = current.vendor_id;
    if (nextRole === "vendor") {
      nextVendorId = vendorIncoming !== undefined ? (vendorIncoming ? String(vendorIncoming) : null) : current.vendor_id;
      if (!nextVendorId) return res.status(400).json({ success: false, error: "vendor_id is required when role is 'vendor'" });
    } else {
      nextVendorId = null;
    }

    let nextGodownId = godownIncoming !== undefined ? (godownIncoming ? String(godownIncoming) : null) : current.godown_id;
    if (nextRole === "godam" && !nextGodownId) nextGodownId = await defaultGodownId();
    if (nextRole !== "godam") nextGodownId = null;

    const supabaseAdmin = getSupabaseAdminClient();

    // Update auth user fields (best-effort). Only update when a non-empty value is provided.
    const authUpdate = {};
    if (emailIncoming !== undefined) {
      const normalized = normalizeEmail(emailIncoming);
      if (normalized) authUpdate.email = normalized;
    }
    if (phoneIncoming !== undefined) {
      const normalized = normalizePhone(phoneIncoming);
      if (normalized) authUpdate.phone = normalized;
    }
    if (passwordIncoming !== undefined) {
      const pass = String(passwordIncoming || "");
      if (!pass || pass.length < 8) {
        return res.status(400).json({ success: false, error: "Password must be at least 8 characters" });
      }
      authUpdate.password = pass;
    }

    if (Object.keys(authUpdate).length > 0) {
      const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, authUpdate);
      if (error) return res.status(400).json({ success: false, error: error.message });
    }

    const updateRes = await pool.query(
      `
      UPDATE profiles
      SET email = $1,
          phone = $2,
          role = $3,
          vendor_id = $4,
          godown_id = $5
      WHERE id = $6
      RETURNING id, email, phone, role, vendor_id, godown_id, created_at
      `,
      [nextEmail || null, nextPhone || null, nextRole, nextVendorId, nextGodownId, userId]
    );

    await writeAdminAudit({
      adminUserId: req.authUser?.id,
      action: "update_user",
      targetTable: "profiles",
      targetId: userId,
      details: { role: nextRole, email: nextEmail || null, phone: nextPhone || null, vendor_id: nextVendorId, godown_id: nextGodownId },
    });

    return res.json({ success: true, profile: updateRes.rows?.[0] || null });
  } catch (err) {
    console.error("❌ admin update user error:", err?.message || err);
    return res.status(500).json({ success: false, error: err?.message || "Failed to update user" });
  }
});

router.delete("/users/:id", requireAdminOrOwnerSupabase, async (req, res) => {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return res.status(500).json({
        success: false,
        error: "Server misconfigured: SUPABASE_SERVICE_ROLE_KEY is missing. Required for deleting users.",
      });
    }

    const userId = String(req.params.id || "").trim();
    if (!userId) return res.status(400).json({ success: false, error: "Missing user id" });

    const supabaseAdmin = getSupabaseAdminClient();
    const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (error) return res.status(400).json({ success: false, error: error.message });

    await writeAdminAudit({
      adminUserId: req.authUser?.id,
      action: "delete_user",
      targetTable: "auth.users",
      targetId: userId,
      details: null,
    });

    return res.json({ success: true });
  } catch (err) {
    console.error("❌ admin delete user error:", err?.message || err);
    return res.status(500).json({ success: false, error: err?.message || "Failed to delete user" });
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
        p.godown_id,
        p.created_at,
        v.name AS vendor_name,
        v.vendor_type,
        g.name AS godown_name
      FROM profiles p
      LEFT JOIN vendors v ON v.id = p.vendor_id
      LEFT JOIN godowns g ON g.id = p.godown_id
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
