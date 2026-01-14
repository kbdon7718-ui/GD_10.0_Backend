import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { getSupabaseAdminClient } from "../utils/supabaseClients.js";

const router = express.Router();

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

router.post("/users", requireOwnerSupabase, async (req, res) => {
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

    if (!role || !["owner", "vendor"].includes(role)) {
      return res.status(400).json({ success: false, error: "Role must be 'owner' or 'vendor'" });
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

export default router;
