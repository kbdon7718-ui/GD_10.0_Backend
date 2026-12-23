import { pool } from "../config/db.js";
import { NotFoundError } from "../middleware/errorHandler.js";

export async function createMaalIn(input) {
  const {
    company_id, godown_id, date, supplier_name,
    source = "kabadiwala", vehicle_number = null,
    notes = null, created_by = "manager",
  } = input;
  const { rows } = await pool.query(
    `INSERT INTO maal_in
      (company_id, godown_id, date, supplier_name, source, vehicle_number, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [company_id, godown_id, date, supplier_name, source,
      vehicle_number, notes, created_by]
  );
  return rows[0];
}

export async function listMaalIn({ company_id, godown_id, date }) {
  const params = [company_id, godown_id];
  let where = "WHERE company_id=$1 AND godown_id=$2";
  if (date) {
    params.push(date);
    where += ` AND date=$${params.length}`;
  }
  const { rows } = await pool.query(
    `SELECT * FROM maal_in ${where} ORDER BY date DESC, created_at DESC`,
    params
  );
  return rows;
}

export async function getMaalIn(id) {
  const header = await pool.query("SELECT * FROM maal_in WHERE id=$1", [id]);
  if (header.rowCount === 0) throw new NotFoundError("Maal In not found");
  const items = await pool.query(
    "SELECT * FROM maal_in_items WHERE maal_in_id=$1 ORDER BY material",
    [id]
  );
  return { maal_in: header.rows[0], items: items.rows };
}
export async function addItems(id, items) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const headerResult = await client.query("SELECT * FROM maal_in WHERE id=$1", [id]);
    if (headerResult.rowCount === 0) throw new NotFoundError("Maal In not found");

    for (const item of items) {
      await client.query(
        `INSERT INTO maal_in_items (maal_in_id, material, weight, rate, amount)
         VALUES ($1,$2,$3,$4,$5)`,
        [id, item.material, item.weight, item.rate, item.amount]
      );
    }

    const totalResult = await client.query(
      "SELECT COALESCE(SUM(amount),0) AS total FROM maal_in_items WHERE maal_in_id=$1",
      [id]
    );
    const totalAmount = Number(totalResult.rows[0].total);
    await client.query("UPDATE maal_in SET total_amount=$1 WHERE id=$2", [totalAmount, id]);

    const header = headerResult.rows[0];
    if (header.source === "feriwala") {
      const vendor = await client.query("SELECT id FROM vendors WHERE name=$1 LIMIT 1", [header.supplier_name]);
      if (vendor.rowCount === 0) throw new NotFoundError("Feriwala vendor not found");
      await client.query(
        `INSERT INTO feriwala_withdrawals
          (id, company_id, godown_id, vendor_id, amount, date, note, created_at)
         VALUES (uuid_generate_v4(),$1,$2,$3,$4,$5,$6,NOW())`,
        [header.company_id, header.godown_id, vendor.rows[0].id,
          totalAmount, header.date, `Maal In purchase (${id})`]
      );
    }

    if (header.source === "kabadiwala") {
      const vendor = await client.query("SELECT id FROM vendors WHERE name=$1 LIMIT 1", [header.supplier_name]);
      if (vendor.rowCount === 0) throw new NotFoundError("Kabadiwala vendor not found");
      await client.query(
        `INSERT INTO kabadiwala_payments
          (id, vendor_id, amount, mode, note, date, created_at)
         VALUES (uuid_generate_v4(),$1,$2,'cash',$3,$4,NOW())`,
        [vendor.rows[0].id, totalAmount, `Maal In purchase (${id})`, header.date]
      );
    }

    await client.query("COMMIT");
    return { total_amount: totalAmount };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function approveMaalIn(id, { action, approved_by }) {
  const status = action === "approve" ? "approved" : "rejected";
  const { rows, rowCount } = await pool.query(
    `UPDATE maal_in SET status=$1, approved_by=$2,
       approved_at=CASE WHEN $1='approved' THEN NOW() ELSE NULL END
     WHERE id=$3 RETURNING *`,
    [status, approved_by, id]
  );
  if (!rowCount) throw new NotFoundError("Maal In not found");
  return rows[0];
}
