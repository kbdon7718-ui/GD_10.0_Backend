async function getFetch() {
  if (typeof fetch === "function") return fetch;
  try {
    const mod = await import("node-fetch");
    return mod.default || mod;
  } catch (e) {
    throw new Error("No fetch implementation available. Install node-fetch or use Node 18+");
  }
}

export async function handleOfferPost(req, res) {
  const body = req.body || {};

  // Compatibility alias: customer backend posts to /api/offer.
  // We log and forward the same payload to existing /api/vendor/offer
  // so SSE vendor UI receives it unchanged.
  try {
    console.log("Pickup offer received", body);
  } catch (_e) {
    console.log("Pickup offer received");
  }

  try {
    const _fetch = await getFetch();
    // Use the actual bound port when possible (avoids env/frontend port mismatches in dev)
    const port = req?.socket?.localPort || process.env.PORT || 3000;
    const url = `http://127.0.0.1:${port}/api/vendor/offer`;

    const forwardResp = await _fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!forwardResp.ok) {
      const txt = await forwardResp.text().catch(() => "");
      console.warn("/api/offer forwarded but got non-2xx:", forwardResp.status, txt);
    }
  } catch (err) {
    console.error("/api/offer forward-to /api/vendor/offer failed:", err?.message || err);
    // Intentionally still return ok:true (compat alias endpoint)
  }

  return res.status(200).json({ ok: true });
}
