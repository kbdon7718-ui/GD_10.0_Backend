import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicClient } from "../utils/supabaseClients.js";
import dotenv from "dotenv";

dotenv.config();

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function getSupabaseUserClient(accessToken) {
  const supabaseUrl = requireEnv("SUPABASE_URL");
  const anonKey = requireEnv("SUPABASE_ANON_KEY");

  return createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

async function getVendorProfileByUserId(accessToken, userId) {
  // Use the vendor's JWT so RLS applies. This avoids requiring SERVICE_ROLE_KEY.
  const supabaseUser = getSupabaseUserClient(accessToken);

  const byId = await supabaseUser
    .from("profiles")
    .select("role,vendor_id,email,phone")
    .eq("id", userId)
    .maybeSingle();

  if (byId.error) throw byId.error;
  if (byId.data) return byId.data;

  const byUserId = await supabaseUser
    .from("profiles")
    .select("role,vendor_id,email,phone")
    .eq("user_id", userId)
    .maybeSingle();

  if (byUserId.error) throw byUserId.error;
  return byUserId.data || null;
}

export async function requireVendorSupabase(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;

    if (!token) {
      return res.status(401).json({ success: false, error: "Missing Bearer token" });
    }

    const supabasePublic = getSupabasePublicClient();
    const { data, error } = await supabasePublic.auth.getUser(token);

    if (error || !data?.user) {
      return res.status(401).json({ success: false, error: "Invalid or expired token" });
    }

    const user = data.user;
    const profile = await getVendorProfileByUserId(token, user.id);

    if (!profile) {
      return res.status(403).json({ success: false, error: "Profile not found" });
    }

    const role = String(profile.role || "").toLowerCase();
    if (role !== "vendor") {
      return res.status(403).json({ success: false, error: "Vendor access required" });
    }

    if (!profile.vendor_id) {
      return res.status(403).json({ success: false, error: "vendor_id missing in profile" });
    }

    req.authUser = user;
    req.vendorProfile = {
      role,
      vendor_id: profile.vendor_id,
      email: profile.email || null,
      phone: profile.phone || null,
    };

    next();
  } catch (err) {
    console.error("❌ requireVendorSupabase error:", err?.message || err);
    res.status(500).json({ success: false, error: "Auth check failed" });
  }
}
