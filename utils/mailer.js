// Transactional e-mail (vendor application received / approved / rejected).
//
// Configure ONE provider in backend/.env (see provider() below) plus:
//   MAIL_FROM="ScrapCo Partners <you@gmail.com>"
// When nothing is configured or sending fails, sendMail() resolves
// { sent: false } within ~12 s, so the calling flow still succeeds; staff see
// in the admin panel that no e-mail went out.

import nodemailer from "nodemailer";

// Providers, in order of preference:
//   BREVO_API_KEY   - Brevo HTTPS API (free 300/day; works on hosts that block SMTP)
//   RESEND_API_KEY  - Resend HTTPS API (needs a verified sending domain)
//   SMTP_*          - any SMTP server. NOTE: Render free web services block
//                     outbound ports 25/465/587, so SMTP only works there on
//                     port 2525 (e.g. Brevo SMTP) or on a paid instance.
const MAIL_TIMEOUT_MS = 10000;

let transporter = null;

function provider() {
  if (process.env.BREVO_API_KEY) return "brevo";
  if (process.env.RESEND_API_KEY) return "resend";
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) return "smtp";
  return null;
}

export function isMailConfigured() {
  return Boolean(provider());
}

function getTransporter() {
  if (transporter) return transporter;
  const port = Number(process.env.SMTP_PORT || 465);
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    // Never let a blocked/slow mail server hang the request that sends it.
    connectionTimeout: MAIL_TIMEOUT_MS,
    greetingTimeout: MAIL_TIMEOUT_MS,
    socketTimeout: MAIL_TIMEOUT_MS,
  });
  return transporter;
}

/** "ScrapCo Partners <a@b.com>" -> { name, email } */
function parseFrom(value) {
  const raw = String(value || process.env.SMTP_USER || "").trim();
  const match = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (match) return { name: match[1].trim() || "ScrapCo", email: match[2].trim() };
  return { name: "ScrapCo", email: raw };
}

async function postJson(url, headers, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${detail.slice(0, 200)}`);
  }
}

async function deliver({ to, subject, text, html }) {
  const from = parseFrom(process.env.MAIL_FROM);
  const kind = provider();
  if (kind === "brevo") {
    return postJson(
      "https://api.brevo.com/v3/smtp/email",
      { "api-key": process.env.BREVO_API_KEY },
      { sender: from, to: [{ email: to }], subject, textContent: text, htmlContent: html || `<pre>${text}</pre>` }
    );
  }
  if (kind === "resend") {
    return postJson(
      "https://api.resend.com/emails",
      { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
      { from: `${from.name} <${from.email}>`, to: [to], subject, text, html }
    );
  }
  return getTransporter().sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text, html });
}

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Simple, mobile-friendly HTML layout shared by all messages. */
export function renderEmail({ heading, paragraphs = [], button = null, footer = "" }) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.55">${escapeHtml(p)}</p>`).join("");
  const cta = button
    ? `<p style="margin:22px 0"><a href="${escapeHtml(button.url)}" style="background:#4338ca;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600;display:inline-block">${escapeHtml(button.label)}</a></p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;padding:28px">
<tr><td>
<div style="font-weight:800;font-size:20px;letter-spacing:.04em;color:#4338ca;margin-bottom:18px">GT<span style="color:#0f172a">C</span> <span style="font-weight:500;font-size:13px;color:#64748b;letter-spacing:0">by ScrapCo</span></div>
<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(heading)}</h1>
${body}${cta}
<p style="margin:24px 0 0;font-size:12px;color:#64748b">${escapeHtml(footer || "This is an automatic message from ScrapCo.")}</p>
</td></tr></table></td></tr></table></body></html>`;
}

/**
 * @returns {Promise<{ sent: boolean, reason?: string }>}
 */
export async function sendMail({ to, subject, text, html }) {
  if (!to) return { sent: false, reason: "no_recipient" };
  if (!isMailConfigured()) {
    console.warn(`[mail] e-mail not configured; skipped "${subject}" to ${to}`);
    return { sent: false, reason: "mail_not_configured" };
  }
  try {
    // Hard ceiling on top of the per-transport timeouts.
    await Promise.race([
      deliver({ to, subject, text, html }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("mail timeout")), MAIL_TIMEOUT_MS + 2000)),
    ]);
    return { sent: true };
  } catch (err) {
    console.error(`[mail] failed "${subject}" to ${to}:`, err?.message || err);
    return { sent: false, reason: "send_failed" };
  }
}
