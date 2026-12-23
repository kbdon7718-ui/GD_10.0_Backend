import { randomUUID } from "crypto";
import { pool } from "../config/db.js";

export async function getAccounts({ company_id, godown_id }) {
  const result = await pool.query(
    `SELECT id, account_name, balance
     FROM rokadi_accounts
     WHERE company_id = $1 AND godown_id = $2 AND account_type = 'bank'
     ORDER BY created_at ASC`,
    [company_id, godown_id]
  );
  return result.rows;
}

export async function getStatement({ company_id, godown_id, account_id }) {
  const params = [company_id, godown_id];
  let accountFilter = "";

  if (account_id) {
    params.push(account_id);
    accountFilter = "AND rt.account_id = $3";
  }

  const result = await pool.query(
    `SELECT rt.id, rt.type, rt.amount, rt.category,
            COALESCE(rt.metadata->>'note', rt.reference) AS reference,
            rt.created_at AS date, ra.account_name
     FROM rokadi_transactions rt
     JOIN rokadi_accounts ra ON ra.id = rt.account_id
     WHERE rt.company_id = $1 AND rt.godown_id = $2
       AND ra.account_type = 'bank' ${accountFilter}
     ORDER BY rt.created_at ASC`,
    params
  );
  return result.rows;
}

export async function addTransaction(type, input) {
  const {
    company_id,
    godown_id,
    account_id,
    amount,
    category = type === "credit" ? "bank_credit" : "bank_debit",
    reference = "",
    date,
  } = input;
  const note =
    reference && String(reference).trim() ? String(reference).trim() : null;
  const metadata = note ? { note } : {};
  const txnId = randomUUID();
  const internalRef = `bank_${type}:${txnId}`;
  const operator = type === "credit" ? "+" : "-";
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO rokadi_transactions
       (id, account_id, company_id, godown_id, type, amount, category,
        reference, metadata, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
      [
        txnId,
        account_id,
        company_id,
        godown_id,
        type,
        amount,
        category,
        internalRef,
        JSON.stringify(metadata),
        date ? `${date} 00:00:00` : new Date(),
      ]
    );
    await client.query(
      `UPDATE rokadi_accounts SET balance = balance ${operator} $1 WHERE id = $2`,
      [amount, account_id]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
