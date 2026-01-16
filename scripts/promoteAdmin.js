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
    "Usage: node scripts/promoteAdmin.js --email <email> [--password <newPw>]"
  );
  process.exit(1);
}

const emailRaw = getArg("--email");
const password = getArg("--password");

if (!emailRaw) usageAndExit();

const email = String(emailRaw).trim().toLowerCase();
if (!email) usageAndExit();

if (password !== null && String(password).length < 8) {
  console.error("Password must be at least 8 characters");
  process.exit(1);
}

if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_SERVICE_ROLE_KEY in environment");
  process.exit(1);
}

const supabaseAdmin = getSupabaseAdminClient();

async function findUserIdByEmail(targetEmail) {
  // Supabase auth admin API is paginated. We scan a few pages.
  let page = 1;
  const perPage = 200;

  while (page <= 20) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;

    const users = data?.users || [];
    const match = users.find((u) => String(u.email || "").toLowerCase() === targetEmail);
    if (match?.id) return match.id;

    if (users.length < perPage) break;
    page += 1;
  }

  return null;
}

try {
  const userId = await findUserIdByEmail(email);
  if (!userId) {
    console.error("User not found in auth by email:", email);
    process.exit(1);
  }

  if (password) {
    const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password: String(password),
    });
    if (error) throw error;
  }

  const profilePayload = {
    id: userId,
    email,
    role: "admin",
    vendor_id: null,
    godown_id: null,
  };

  const upsertRes = await supabaseAdmin
    .from("profiles")
    .upsert(profilePayload, { onConflict: "id" });

  if (upsertRes.error) throw upsertRes.error;

  console.log("Promoted user to admin:", { id: userId, email });
} catch (err) {
  console.error("Promote admin failed:", err?.message || err);
  process.exit(1);
}
