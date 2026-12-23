import { randomUUID } from "crypto";
import { pool } from "../config/db.js";
import {
  NotFoundError,
  ValidationError,
} from "../middleware/errorHandler.js";

function transactionDate(date) {
  return date ? `${date} 00:00:00` : new Date();
}

function noteMetadata(reference) {
  const note =
    reference && String(reference).trim() ? String(reference).trim() : null;
  return note ? { note } : {};
}

export async function getAccounts({ company_id, godown_id }) {
  const result = await pool.query(
    `SELECT id, account_name, account_type, balance
     FROM rokadi_accounts
     WHERE company_id = $1 AND godown_id = $2
     ORDER BY created_at ASC`,
    [company_id, godown_id]
  );
  return result.rows;
}

export async function addManualCredit(input) {
  const {
    company_id,
    godown_id,
    account_id,
    type,
    amount,
    category = "manual cash",
    reference = "",
    created_by = null,
    date,
  } = input;

  if (type !== "credit") {
    throw new ValidationError("Only CREDIT entries are allowed manually");
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const txnId = randomUUID();
    await client.query(
      `INSERT INTO rokadi_transactions
       (id, account_id, company_id, godown_id, type, amount, category,
        reference, metadata, created_by, created_at)
       VALUES ($1,$2,$3,$4,'credit',$5,$6,$7,$8::jsonb,$9,$10)`,
      [
        txnId,
        account_id,
        company_id,
        godown_id,
        amount,
        category,
        `rokadi_manual:${txnId}`,
        JSON.stringify(noteMetadata(reference)),
        created_by,
        transactionDate(date),
      ]
    );
    await client.query(
      "UPDATE rokadi_accounts SET balance = balance + $1 WHERE id = $2",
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

export async function debit(input) {
  const {
    company_id,
    godown_id,
    amount,
    payment_mode,
    category,
    reference = "",
    date,
  } = input;
  const accountType = payment_mode === "cash" ? "cash" : "bank";
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const accountResult = await client.query(
      `SELECT id, balance FROM rokadi_accounts
       WHERE company_id = $1 AND godown_id = $2 AND account_type = $3
       LIMIT 1`,
      [company_id, godown_id, accountType]
    );
    if (accountResult.rowCount === 0) {
      throw new NotFoundError(`${accountType} account not found`);
    }

    const account = accountResult.rows[0];
    if (account.balance < amount) {
      throw new ValidationError("Insufficient balance");
    }

    const txnId = randomUUID();
    await client.query(
      `INSERT INTO rokadi_transactions
       (id, account_id, company_id, godown_id, type, amount, category,
        reference, metadata, created_at)
       VALUES ($1,$2,$3,$4,'debit',$5,$6,$7,$8::jsonb,$9)`,
      [
        txnId,
        account.id,
        company_id,
        godown_id,
        amount,
        category,
        `rokadi_debit:${txnId}`,
        JSON.stringify(noteMetadata(reference)),
        transactionDate(date),
      ]
    );
    await client.query(
      "UPDATE rokadi_accounts SET balance = balance - $1 WHERE id = $2",
      [amount, account.id]
    );
    await client.query("COMMIT");
    return { accountType };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function addTransaction(input) {
  const {
    company_id,
    godown_id,
    account_id,
    related_account_id = null,
    type,
    amount,
    category = "",
    reference = "",
    created_by = null,
    date,
  } = input;

  if (type === "transfer" && !related_account_id) {
    throw new ValidationError("related_account_id is required for transfer");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const metadata = JSON.stringify(noteMetadata(reference));
    const createdAt = transactionDate(date);

    if (type === "transfer") {
      const transferGroupId = randomUUID();
      await client.query(
        `INSERT INTO rokadi_transactions
         (id, account_id, related_account_id, company_id, godown_id, type,
          amount, category, reference, metadata, created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,'transfer',$6,$7,$8,$9::jsonb,$10,$11)`,
        [
          randomUUID(),
          account_id,
          related_account_id,
          company_id,
          godown_id,
          amount,
          category,
          `rokadi_transfer:${transferGroupId}:debit`,
          metadata,
          created_by,
          createdAt,
        ]
      );
      await client.query(
        `INSERT INTO rokadi_transactions
         (id, account_id, related_account_id, company_id, godown_id, type,
          amount, category, reference, metadata, created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,'credit',$6,$7,$8,$9::jsonb,$10,$11)`,
        [
          randomUUID(),
          related_account_id,
          account_id,
          company_id,
          godown_id,
          amount,
          category,
          `rokadi_transfer:${transferGroupId}:credit`,
          metadata,
          created_by,
          createdAt,
        ]
      );
      await client.query(
        "UPDATE rokadi_accounts SET balance = balance - $1 WHERE id = $2",
        [amount, account_id]
      );
      await client.query(
        "UPDATE rokadi_accounts SET balance = balance + $1 WHERE id = $2",
        [amount, related_account_id]
      );
    } else {
      const txnId = randomUUID();
      await client.query(
        `INSERT INTO rokadi_transactions
         (id, account_id, related_account_id, company_id, godown_id, type,
          amount, category, reference, metadata, created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12)`,
        [
          txnId,
          account_id,
          related_account_id,
          company_id,
          godown_id,
          type,
          amount,
          category,
          `rokadi:${txnId}`,
          metadata,
          created_by,
          createdAt,
        ]
      );

      if (type === "credit" || type === "debit") {
        const operator = type === "credit" ? "+" : "-";
        await client.query(
          `UPDATE rokadi_accounts SET balance = balance ${operator} $1 WHERE id = $2`,
          [amount, account_id]
        );
      }
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function getHistory({ company_id, godown_id, accountType }) {
  const result = await pool.query(
    `SELECT rt.id, rt.type, rt.amount, rt.category,
            COALESCE(rt.metadata->>'note', rt.reference) AS reference,
            rt.created_at AS date, ra.account_name
     FROM rokadi_transactions rt
     JOIN rokadi_accounts ra ON ra.id = rt.account_id
     WHERE rt.company_id = $1 AND rt.godown_id = $2
       AND ra.account_type = $3
     ORDER BY rt.created_at ASC`,
    [company_id, godown_id, accountType]
  );
  return result.rows;
}
