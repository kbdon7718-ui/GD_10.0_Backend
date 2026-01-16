import dotenv from "dotenv";
import { getSupabaseAdminClient } from "../utils/supabaseClients.js";

dotenv.config();

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return null;
  return process.argv[idx + 1] || null;
}

function usageAndExit() {
  console.log(
    "Usage: node scripts/createAuthUser.js --role godam|vendor|admin --password <pw> [--email <email>] [--phone <phone>] [--vendor_id <uuid>]"
  );
  process.exit(1);
}

function normalizeRole(inputRole) {
  const r = String(inputRole || "").trim().toLowerCase();
  if (r === "owner" || r === "manager") return "godam";
  if (r === "godam" || r === "vendor" || r === "admin") return r;
  return "";
}

const role = normalizeRole(getArg("--role"));
const email = getArg("--email");
const phone = getArg("--phone");
const password = getArg("--password");
const vendorId = getArg("--vendor_id");

if (!role || !["godam", "vendor", "admin"].includes(role)) usageAndExit();
if (!password || password.length < 8) usageAndExit();
if (!email && !phone) usageAndExit();
if (role === "vendor" && !vendorId) usageAndExit();

const supabaseAdmin = getSupabaseAdminClient();

const { data, error } = await supabaseAdmin.auth.admin.createUser({
  email: email || undefined,
  phone: phone || undefined,
  password,
  email_confirm: Boolean(email),
  phone_confirm: Boolean(phone),
});

if (error) {
  console.error("Create user failed:", error.message);
  process.exit(1);
}

const user = data?.user;
if (!user?.id) {
  console.error("Create user failed: no user returned");
  process.exit(1);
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
  await supabaseAdmin.auth.admin.deleteUser(user.id).catch(() => null);
  console.error("Profile insert failed:", profileRes.error.message);
  process.exit(1);
}

console.log("Created:", { id: user.id, role, email: user.email, phone: user.phone });
