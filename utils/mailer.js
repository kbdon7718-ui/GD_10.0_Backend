// Transactional e-mail (vendor application received / approved / rejected).
//
// Uses SMTP so any provider works: Gmail (App Password), Zoho, Brevo, Resend
// SMTP, etc. Configure in backend/.env:
//   SMTP_HOST=smtp.gmail.com
//   SMTP_PORT=465
//   SMTP_USER=you@gmail.com
//   SMTP_PASS=<16-character app password>
//   MAIL_FROM="ScrapCo Partners <you@gmail.com>"
// When SMTP is not configured, sendMail() resolves { sent: false } so the
// calling flow still succeeds; staff see in the admin panel that no e-mail went out.

import nodemailer from "nodemailer";

let transporter = null;

export function isMailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter() {
  if (transporter) return transporter;
  const port = Number(process.env.SMTP_PORT || 465);
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return transporter;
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
    console.warn(`[mail] SMTP not configured; skipped "${subject}" to ${to}`);
    return { sent: false, reason: "smtp_not_configured" };
  }
  try {
    await getTransporter().sendMail({
      from: process.env.MAIL_FROM || process.env.SMTP_USER,
      to,
      subject,
      text,
      html,
    });
    return { sent: true };
  } catch (err) {
    console.error(`[mail] failed "${subject}" to ${to}:`, err?.message || err);
    return { sent: false, reason: "send_failed" };
  }
}
