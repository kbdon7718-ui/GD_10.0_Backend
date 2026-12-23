async function getFetch() {
  if (typeof fetch === "function") return fetch;
  const mod = await import("node-fetch");
  return mod.default || mod;
}

export async function handleOfferPost(req, res, next) {
  const body = req.body || {};
  try {
    console.log("Pickup offer received", body);
    const request = await getFetch();
    const port = process.env.PORT || 3000;
    const response = await request(`http://127.0.0.1:${port}/api/vendor/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.warn("/api/offer forwarded but got non-2xx:", response.status, detail);
    }
    return res.json({ success: true, data: { forwarded: response.ok } });
  } catch (err) {
    // Forwarding failure is a compatibility success; only response failures are unexpected.
    console.error("/api/offer forward-to /api/vendor/offer failed:", err?.message || err);
    try {
      return res.json({ success: true, data: { forwarded: false } });
    } catch (responseError) {
      return next(responseError);
    }
  }
}
