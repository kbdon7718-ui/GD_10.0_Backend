// Expense model
//
// Owns ALL persistence for the expenses domain: raw `pool.query` SQL and the
// BEGIN/COMMIT/ROLLBACK transactions that previously lived inline in
// routes/expenses.js. Controllers call these functions with already-validated
// input and never touch SQL directly. (Req 6.1)
//
// This is the reference model other domains copy.

import { randomUUID } from "crypto";
import { pool } from "../config/db.js";
import { NotFoundError } from "../middleware/errorHandler.js";

/**
 * Record a new expense and its side effects inside a single transaction:
 *  - locate the matching rokadi account (cash|bank),
 *  - insert the expense,
 *  - optionally mirror a Feriwala withdrawal / Kabadiwala payment,
 *  - insert the debit rokadi_transaction and decrement the account balance.
 *
 * @param {object} input validated create-expense payload
 * @returns {Promise<{ expense_id: string }>}
 */
export async function createExpense(input) {
  const {
    company_id,
    godown_id,
    date,
    category,
    description,
    amount,
    payment_mode,
    paid_to,
    vendor_id, // feriwala / kabadiwala
  } = input;

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    /* ===============================
       PAYMENT MODE
    =============================== */
    const pm = (payment_mode || "cash").toLowerCase();
    const rokadiType = pm === "cash" ? "cash" : "bank";

    /* ===============================
       FIND ROKADI ACCOUNT
    =============================== */
    const accRes = await client.query(
      `
      SELECT id
      FROM rokadi_accounts
      WHERE company_id=$1
        AND godown_id=$2
        AND account_type=$3
      LIMIT 1
      `,
      [company_id, godown_id, rokadiType]
    );

    if (accRes.rowCount === 0) {
      throw new Error(`Rokadi ${rokadiType} account not found`);
    }

    const account_id = accRes.rows[0].id;

    /* ===============================
       SAVE EXPENSE
    =============================== */
    const expenseRes = await client.query(
      `
      INSERT INTO expenses
      (
        company_id,
        godown_id,
        date,
        category,
        description,
        amount,
        payment_mode,
        paid_to,
        account_id,
        created_at
      )
      VALUES
      ($1,$2,$3,$4,$5,$6,$7,$8,NULL,NOW())
      RETURNING id;
      `,
      [
        company_id,
        godown_id,
        date || new Date(),
        category,
        description || "",
        amount,
        pm,
        paid_to || "",
      ]
    );

    const expense_id = expenseRes.rows[0].id;

    /* =====================================================
       FERIWALA HISAB
    ===================================================== */
    if (category === "Feriwala" && vendor_id) {
      await client.query(
        `
        INSERT INTO feriwala_withdrawals
        (
          id, company_id, godown_id, vendor_id,
          amount, date, note, created_at
        )
        VALUES
        (
          uuid_generate_v4(),
          $1,$2,$3,
          $4::numeric,$5,$6,NOW()
        )
        `,
        [
          company_id,
          godown_id,
          vendor_id,
          amount,
          date || new Date(),
          description || "",
        ]
      );
    }

    /* =====================================================
       KABADIWALA HISAB
    ===================================================== */
    if (category === "Kabadiwala" && vendor_id) {
      await client.query(
        `
        INSERT INTO kabadiwala_payments
        (
          id,
          vendor_id,
          amount,
          mode,
          note,
          date,
          created_at
        )
        VALUES
        (
          uuid_generate_v4(),
          $1,
          $2::numeric,
          $3,
          $4,
          $5,
          NOW()
        )
        `,
        [
          vendor_id,
          amount,
          pm,
          description || "",
          date || new Date(),
        ]
      );
    }

    /* =====================================================
       ROKADI TRANSACTION
    ===================================================== */
    const displayRef = `${category}: ${paid_to || description || ""}`;
    const displayRefVal =
      displayRef && String(displayRef).trim() ? String(displayRef).trim() : null;
    const txnId = randomUUID();
    const internalRef = `expense:${expense_id}`;
    const metadata = {
      source: "expense",
      expense_id,
      note: displayRefVal,
    };

    await client.query(
      `
      INSERT INTO rokadi_transactions
        (id, account_id, company_id, godown_id, type, amount, category, reference, metadata, created_at)
      VALUES
        ($1,$2,$3,$4,'debit',$5::numeric,'expense',$6,$7::jsonb,NOW())
      `,
      [
        txnId,
        account_id,
        company_id,
        godown_id,
        amount,
        internalRef,
        JSON.stringify(metadata),
      ]
    );

    await client.query(
      `UPDATE rokadi_accounts SET balance = balance - $1 WHERE id=$2`,
      [amount, account_id]
    );

    await client.query("COMMIT");

    return { expense_id };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * List expenses for a company/godown, optionally filtered to a single date.
 * @returns {Promise<object[]>} expense rows, newest first
 */
export async function listExpenses({ company_id, godown_id, date }) {
  const result = await pool.query(
    `
    SELECT *
    FROM expenses
    WHERE company_id=$1
      AND godown_id=$2
      AND ($3::date IS NULL OR date::date=$3::date)
    ORDER BY created_at DESC
    `,
    [company_id, godown_id, date || null]
  );

  return result.rows;
}

/**
 * Aggregate expenses over a date range (defaults span all history).
 * @returns {Promise<object>} the single summary row
 */
export async function getExpenseSummary({
  company_id,
  godown_id,
  start_date,
  end_date,
}) {
  const result = await pool.query(
    `
    SELECT
      COUNT(*) AS total_entries,
      COALESCE(SUM(amount),0) AS total_amount,
      COALESCE(SUM(CASE WHEN payment_mode='cash' THEN amount ELSE 0 END),0) AS cash,
      COALESCE(SUM(CASE WHEN payment_mode!='cash' THEN amount ELSE 0 END),0) AS bank
    FROM expenses
    WHERE company_id=$1
      AND godown_id=$2
      AND date BETWEEN $3::date AND $4::date
    `,
    [
      company_id,
      godown_id,
      start_date || "2000-01-01",
      end_date || "2100-12-31",
    ]
  );

  return result.rows[0];
}

/**
 * Delete an expense and post a compensating credit rokadi_transaction inside a
 * single transaction.
 * @param {string} id expense id
 * @returns {Promise<{ id: string }>}
 * @throws {NotFoundError} when no expense matches the id
 */
export async function deleteExpense(id) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const expRes = await client.query(`SELECT * FROM expenses WHERE id=$1`, [id]);

    if (expRes.rowCount === 0) {
      throw new NotFoundError("Expense not found");
    }

    const exp = expRes.rows[0];

    await client.query(
      `
      INSERT INTO rokadi_transactions
      (
        account_id, company_id, godown_id,
        type, amount, category, reference, created_at
      )
      VALUES
      ($1,$2,$3,'credit',$4::numeric,'expense-reversal',$5,NOW())
      `,
      [
        exp.account_id,
        exp.company_id,
        exp.godown_id,
        exp.amount,
        `expense_reversal:${id}:${randomUUID()}`,
      ]
    );

    await client.query(`DELETE FROM expenses WHERE id=$1`, [id]);

    await client.query("COMMIT");

    return { id };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Update the mutable fields of an existing expense.
 * @param {string} id expense id
 * @param {object} fields validated { category, description, paid_to, amount }
 * @returns {Promise<{ id: string }>}
 * @throws {NotFoundError} when no expense matches the id
 */
export async function updateExpense(id, { category, description, paid_to, amount }) {
  const result = await pool.query(
    `
    UPDATE expenses
    SET
      category=$1,
      description=$2,
      paid_to=$3,
      amount=$4::numeric
    WHERE id=$5
    RETURNING id
    `,
    [category, description, paid_to, amount, id]
  );

  if (result.rowCount === 0) {
    throw new NotFoundError("Expense not found");
  }

  return { id: result.rows[0].id };
}

export default {
  createExpense,
  listExpenses,
  getExpenseSummary,
  deleteExpense,
  updateExpense,
};
