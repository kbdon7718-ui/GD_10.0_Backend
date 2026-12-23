import { randomUUID } from "crypto";
import { pool } from "../config/db.js";
import { NotFoundError } from "../middleware/errorHandler.js";

function calculatedSale(input) {
  const bill_amount = Number(input.weight) * Number(input.bill_rate);
  const original_amount = Number(input.weight) * Number(input.original_rate);
  const gst_amount = (bill_amount * Number(input.gst_percent)) / 100;
  return { ...input, bill_amount, original_amount, gst_amount };
}

const SALE_COLUMNS = [
  "firm_name", "bill_to", "ship_to", "date", "weight", "bill_rate",
  "bill_amount", "original_rate", "original_amount", "gst_percent",
  "gst_amount", "freight", "freight_payment_status", "vehicle_no",
];

function saleValues(sale) {
  return SALE_COLUMNS.map((key) => sale[key]);
}

export async function createSale(input) {
  const sale = calculatedSale(input);
  const { rows } = await pool.query(
    `INSERT INTO maal_out
      (id, company_id, godown_id, ${SALE_COLUMNS.join(", ")}, created_at)
     VALUES (uuid_generate_v4(), $1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NOW())
     RETURNING *`,
    [sale.company_id, sale.godown_id, ...saleValues(sale)]
  );
  return rows[0];
}

export async function updateSale(id, input) {
  const sale = calculatedSale(input);
  const { rows, rowCount } = await pool.query(
    `UPDATE maal_out SET
      firm_name=$1, bill_to=$2, ship_to=$3, date=$4::date, weight=$5,
      bill_rate=$6, bill_amount=$7, original_rate=$8, original_amount=$9,
      gst_percent=$10, gst_amount=$11, freight=$12,
      freight_payment_status=$13, vehicle_no=$14
     WHERE id=$15 RETURNING *`,
    [...saleValues(sale), id]
  );
  if (!rowCount) throw new NotFoundError("Sale not found");
  return rows[0];
}
export async function deleteSale(id) {
  const result = await pool.query("DELETE FROM maal_out WHERE id=$1 RETURNING id", [id]);
  if (!result.rowCount) throw new NotFoundError("Sale not found");
  return { id: result.rows[0].id };
}

function buildDateFilter({ company_id, godown_id, month, date }) {
  const params = [company_id, godown_id];
  let where = "company_id=$1 AND godown_id=$2";
  if (month) {
    params.push(month);
    where += ` AND TO_CHAR(date, 'YYYY-MM')=$${params.length}`;
  } else if (date) {
    params.push(date);
    where += ` AND date=$${params.length}::date`;
  }
  return { params, where };
}

export async function listSales(filters) {
  const { params, where } = buildDateFilter(filters);
  const { rows } = await pool.query(
    `SELECT *, (COALESCE(original_amount,0)+COALESCE(gst_amount,0)) AS total_invoice_amount
     FROM maal_out WHERE ${where} ORDER BY date DESC, created_at DESC`,
    params
  );
  return rows;
}

export async function createPayment(input) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const payment = await client.query(
      `INSERT INTO maal_out_payments (firm_name, amount, date, company_id, godown_id)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [input.firm_name, input.amount, input.date, input.company_id, input.godown_id]
    );
    const paymentId = payment.rows[0].id;
    const account = await client.query(
      "SELECT get_bank_rokadi_account($1,$2) AS account_id",
      [input.company_id, input.godown_id]
    );
    const accountId = account.rows[0].account_id;
    const before = await client.query(
      "SELECT balance::numeric AS balance FROM rokadi_accounts WHERE id=$1 FOR UPDATE",
      [accountId]
    );
    const beforeBalance = Number(before.rows[0]?.balance ?? 0);
    await client.query(
      `INSERT INTO rokadi_transactions
        (id, account_id, company_id, godown_id, type, amount, reference, metadata, category)
       VALUES ($1,$2,$3,$4,'credit',$5,$6,$7::jsonb,'mill_payment')`,
      [randomUUID(), accountId, input.company_id, input.godown_id, input.amount,
        `maal_out_payment:${paymentId}`, JSON.stringify({
          source: "maal_out", maal_out_payment_id: paymentId,
          note: `Mill payment: ${input.firm_name}`,
        })]
    );
    const after = await client.query(
      "SELECT balance::numeric AS balance FROM rokadi_accounts WHERE id=$1",
      [accountId]
    );
    if (Number(after.rows[0]?.balance ?? 0) === beforeBalance) {
      await client.query("UPDATE rokadi_accounts SET balance=balance+$1 WHERE id=$2", [input.amount, accountId]);
    }
    await client.query("COMMIT");
    return { payment_id: paymentId };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
export async function updatePayment(id, input) {
  const { rows, rowCount } = await pool.query(
    `UPDATE maal_out_payments SET firm_name=$1, amount=$2, date=$3::date
     WHERE id=$4 RETURNING *`,
    [input.firm_name, input.amount, input.date, id]
  );
  if (!rowCount) throw new NotFoundError("Payment not found");
  return rows[0];
}

export async function deletePayment(id) {
  const result = await pool.query(
    "DELETE FROM maal_out_payments WHERE id=$1 RETURNING id", [id]
  );
  if (!result.rowCount) throw new NotFoundError("Payment not found");
  return { id: result.rows[0].id };
}

export async function listPayments(filters) {
  const { params, where } = buildDateFilter(filters);
  const { rows } = await pool.query(
    `SELECT * FROM maal_out_payments WHERE ${where}
     ORDER BY date DESC, created_at DESC`,
    params
  );
  return rows;
}
