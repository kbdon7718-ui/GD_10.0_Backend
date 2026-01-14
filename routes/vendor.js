import express from "express";
import { pool } from "../config/db.js";
import { requireVendorSupabase } from "../middleware/requireVendorSupabase.js";
import dotenv from "dotenv";

dotenv.config();

const router = express.Router();

router.get("/me", requireVendorSupabase, async (req, res) => {
  try {
    const { vendor_id, email, phone } = req.vendorProfile;

    const vendorRes = await pool.query(
      "SELECT id AS vendor_id, name AS vendor_name, vendor_type FROM vendors WHERE id = $1 LIMIT 1",
      [vendor_id]
    );

    if (vendorRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: "Vendor not found" });
    }

    return res.json({
      success: true,
      vendor: vendorRes.rows[0],
      profile: { vendor_id, email, phone, role: "vendor" },
    });
  } catch (err) {
    console.error("❌ vendor /me error:", err?.message || err);
    res.status(500).json({ success: false, error: "Failed to load vendor profile" });
  }
});

router.get("/ledger", requireVendorSupabase, async (req, res) => {
  try {
    const { company_id, godown_id } = req.query;
    const { vendor_id } = req.vendorProfile;

    if (!company_id || !godown_id) {
      return res.status(400).json({ success: false, error: "company_id and godown_id required" });
    }

    const vendorRes = await pool.query(
      "SELECT id AS vendor_id, name AS vendor_name, vendor_type FROM vendors WHERE id = $1 LIMIT 1",
      [vendor_id]
    );

    if (vendorRes.rowCount === 0) {
      return res.status(404).json({ success: false, error: "Vendor not found" });
    }

    const vendor = vendorRes.rows[0];
    const vendorType = String(vendor.vendor_type || "").toLowerCase();

    if (vendorType === "feriwala") {
      const purchases = await pool.query(
        `
        SELECT 
          fr.date,
          'purchase' AS type,
          string_agg(
            fs.material || ' (' || fs.weight || 'kg × ₹' || fs.rate || ')',
            E'\n'
          ) AS description,
          fr.total_amount AS amount
        FROM feriwala_records fr
        JOIN feriwala_scraps fs ON fs.feriwala_id = fr.id
        WHERE fr.company_id = $1
          AND fr.godown_id = $2
          AND fr.vendor_id = $3
        GROUP BY fr.id, fr.date, fr.total_amount
        `,
        [company_id, godown_id, vendor_id]
      );

      const payments = await pool.query(
        `
        SELECT 
          fw.date,
          'payment' AS type,
          COALESCE(fw.note, 'Payment') AS description,
          fw.amount
        FROM feriwala_withdrawals fw
        WHERE fw.company_id = $1
          AND fw.godown_id = $2
          AND fw.vendor_id = $3
        `,
        [company_id, godown_id, vendor_id]
      );

      const merged = [...purchases.rows, ...payments.rows].sort(
        (a, b) => new Date(a.date) - new Date(b.date)
      );

      let runningBalance = 0;
      const ledger = merged.map((row) => {
        if (row.type === "purchase") runningBalance -= Number(row.amount);
        else runningBalance += Number(row.amount);

        return { ...row, balance: runningBalance };
      });

      return res.json({
        success: true,
        vendor,
        ledger,
        outstanding: runningBalance,
      });
    }

    if (vendorType === "kabadiwala") {
      const purchases = await pool.query(
        `
        SELECT
          kr.date,
          'purchase' AS type,
          string_agg(
            ks.material || ' (' || ks.weight || 'kg × ₹' || ks.rate || ')',
            E'\n'
          ) AS description,
          kr.total_amount AS amount
        FROM kabadiwala_records kr
        JOIN kabadiwala_scraps ks ON ks.kabadiwala_id = kr.id
        WHERE kr.company_id = $1
          AND kr.godown_id = $2
          AND kr.vendor_id = $3
        GROUP BY kr.id, kr.date, kr.total_amount
        `,
        [company_id, godown_id, vendor_id]
      );

      const payments = await pool.query(
        `
        SELECT
          p.date,
          'payment' AS type,
          COALESCE(NULLIF(p.note, ''), 'Payment') AS description,
          p.amount AS amount
        FROM kabadiwala_payments p
        JOIN kabadiwala_records kr ON kr.id = p.kabadiwala_id
        WHERE kr.company_id = $1
          AND kr.godown_id = $2
          AND kr.vendor_id = $3
        `,
        [company_id, godown_id, vendor_id]
      );

      const merged = [...purchases.rows, ...payments.rows].sort(
        (a, b) => new Date(a.date) - new Date(b.date)
      );

      let runningBalance = 0;
      const ledger = merged.map((row) => {
        if (row.type === "purchase") runningBalance -= Number(row.amount);
        else runningBalance += Number(row.amount);

        return { ...row, balance: runningBalance };
      });

      return res.json({
        success: true,
        vendor,
        ledger,
        outstanding: runningBalance,
      });
    }

    return res.status(400).json({
      success: false,
      error: `Unsupported vendor_type: ${vendor.vendor_type}`,
    });
  } catch (err) {
    console.error("❌ vendor /ledger error:", err?.message || err);
    res.status(500).json({ success: false, error: "Failed to load vendor ledger" });
  }
});

router.get("/rates", requireVendorSupabase, async (req, res) => {
  try {
    const { vendor_id } = req.vendorProfile;

    const result = await pool.query(
      `
      SELECT
        st.id AS scrap_type_id,
        st.material_type,
        COALESCE(vr.vendor_rate, st.global_rate) AS effective_rate
      FROM scrap_types st
      LEFT JOIN vendor_rates vr
        ON vr.scrap_type_id = st.id
       AND vr.vendor_id = $1
      ORDER BY st.material_type ASC
      `,
      [vendor_id]
    );

    const rates = result.rows.map((r) => ({
      scrap_type_id: r.scrap_type_id,
      material_type: r.material_type,
      effective_rate: r.effective_rate,
    }));

    res.json({ success: true, rates });
  } catch (err) {
    console.error("❌ vendor /rates error:", err?.message || err);
    res.status(500).json({ success: false, error: "Failed to load rates" });
  }
});

export default router;
