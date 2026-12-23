import { pool } from "../config/db.js";
import { NotFoundError } from "../middleware/errorHandler.js";

export async function addMaterial({ material_type, base_rate }) {
  const result = await pool.query(
    `INSERT INTO scrap_types (id, material_type, global_rate, last_updated)
     VALUES (uuid_generate_v4(), $1, $2, NOW()) RETURNING *`,
    [material_type, base_rate]
  );
  return result.rows[0];
}

export async function getGlobalRates() {
  const result = await pool.query(
    "SELECT * FROM scrap_types ORDER BY material_type ASC"
  );
  return result.rows;
}

export async function updateGlobalRate({
  scrap_type_id,
  new_global_rate,
}) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const globalResult = await client.query(
      `UPDATE scrap_types
       SET global_rate = $1, last_updated = NOW()
       WHERE id = $2 RETURNING *`,
      [new_global_rate, scrap_type_id]
    );

    if (globalResult.rowCount === 0) {
      throw new NotFoundError("scrap_type not found");
    }

    const vendorRates = await client.query(
      `SELECT id, vendor_id, rate_offset
       FROM vendor_rates WHERE scrap_type_id = $1`,
      [scrap_type_id]
    );
    const affectedVendors = [];

    for (const vendorRate of vendorRates.rows) {
      const newVendorRate =
        Number(new_global_rate) + Number(vendorRate.rate_offset || 0);
      await client.query(
        "UPDATE vendor_rates SET vendor_rate = $1 WHERE id = $2",
        [newVendorRate, vendorRate.id]
      );
      affectedVendors.push({
        vendor_rate_id: vendorRate.id,
        vendor_id: vendorRate.vendor_id,
        new_vendor_rate: newVendorRate,
        rate_offset: vendorRate.rate_offset,
      });
    }

    await client.query("COMMIT");
    return {
      updatedGlobal: globalResult.rows[0],
      affectedVendors,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function addVendor({ name, vendor_type }) {
  const result = await pool.query(
    `INSERT INTO vendors (id, name, vendor_type, created_at)
     VALUES (uuid_generate_v4(), $1, $2, NOW()) RETURNING *`,
    [name, vendor_type]
  );
  return result.rows[0];
}

export async function setVendorRate({
  vendor_id,
  scrap_type_id,
  vendor_rate,
}) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const globalResult = await client.query(
      "SELECT global_rate FROM scrap_types WHERE id = $1",
      [scrap_type_id]
    );
    if (globalResult.rowCount === 0) {
      throw new NotFoundError("material not found");
    }

    const rateOffset =
      Number(vendor_rate) - Number(globalResult.rows[0].global_rate);
    const updated = await client.query(
      `UPDATE vendor_rates SET vendor_rate = $1, rate_offset = $2
       WHERE vendor_id = $3 AND scrap_type_id = $4 RETURNING *`,
      [vendor_rate, rateOffset, vendor_id, scrap_type_id]
    );

    let vendorRateRow = updated.rows[0];
    if (!vendorRateRow) {
      const inserted = await client.query(
        `INSERT INTO vendor_rates
         (id, vendor_id, scrap_type_id, vendor_rate, rate_offset)
         VALUES (uuid_generate_v4(), $1, $2, $3, $4) RETURNING *`,
        [vendor_id, scrap_type_id, vendor_rate, rateOffset]
      );
      vendorRateRow = inserted.rows[0];
    }

    await client.query("COMMIT");
    return vendorRateRow;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function updateVendorRate({
  vendor_id,
  scrap_type_id,
  new_vendor_rate,
}) {
  const globalResult = await pool.query(
    "SELECT global_rate FROM scrap_types WHERE id = $1",
    [scrap_type_id]
  );
  if (globalResult.rowCount === 0) {
    throw new NotFoundError("material not found");
  }

  const rateOffset =
    Number(new_vendor_rate) - Number(globalResult.rows[0].global_rate);
  const updated = await pool.query(
    `UPDATE vendor_rates SET vendor_rate = $1, rate_offset = $2
     WHERE vendor_id = $3 AND scrap_type_id = $4 RETURNING *`,
    [new_vendor_rate, rateOffset, vendor_id, scrap_type_id]
  );
  return updated.rows[0];
}
export async function getVendorsWithRates() {
  const result = await pool.query(
    `SELECT v.id AS vendor_id, v.name AS vendor_name, v.vendor_type,
            vr.id AS rate_id, vr.scrap_type_id,
            st.material_type AS scrap_type, vr.vendor_rate, vr.rate_offset
     FROM vendors v
     LEFT JOIN vendor_rates vr ON vr.vendor_id = v.id
     LEFT JOIN scrap_types st ON st.id = vr.scrap_type_id
     ORDER BY v.name ASC, st.material_type ASC`
  );
  return result.rows;
}

export async function deleteMaterial(scrapTypeId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "DELETE FROM vendor_rates WHERE scrap_type_id = $1",
      [scrapTypeId]
    );
    const deleted = await client.query(
      "DELETE FROM scrap_types WHERE id = $1 RETURNING *",
      [scrapTypeId]
    );
    if (deleted.rowCount === 0) {
      throw new NotFoundError("Material not found");
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteVendor(vendorId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM vendor_rates WHERE vendor_id = $1", [
      vendorId,
    ]);
    const deleted = await client.query(
      "DELETE FROM vendors WHERE id = $1 RETURNING *",
      [vendorId]
    );
    if (deleted.rowCount === 0) {
      throw new NotFoundError("Vendor not found");
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
