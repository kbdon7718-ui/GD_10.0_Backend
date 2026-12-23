import { randomUUID } from "crypto";
import { pool } from "../config/db.js";
import { NotFoundError, ValidationError } from "../middleware/errorHandler.js";

function currentDate() {
  return new Date().toISOString().slice(0, 10);
}

function numericValue(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new ValidationError(`${field} must be a valid number`);
  return number;
}

function requireScraps(scraps) {
  if (!Array.isArray(scraps) || scraps.length === 0) {
    throw new ValidationError("Missing required fields");
  }
}

async function upsertDailyBalance(client, company_id, godown_id, vendor_id, date) {
  const prevPurchRes = await client.query(
    `SELECT COALESCE(SUM(total_amount),0) AS prev_purchase
     FROM feriwala_records
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3 AND date < $4::date`,
    [company_id, godown_id, vendor_id, date]
  );
  const prevPaidRes = await client.query(
    `SELECT COALESCE(SUM(amount),0) AS prev_paid
     FROM feriwala_withdrawals
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3 AND date < $4::date`,
    [company_id, godown_id, vendor_id, date]
  );
  const todayPurchaseRes = await client.query(
    `SELECT COALESCE(SUM(total_amount),0) AS today_purchase
     FROM feriwala_records
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3 AND date = $4::date`,
    [company_id, godown_id, vendor_id, date]
  );
  const todayPaidRes = await client.query(
    `SELECT COALESCE(SUM(amount),0) AS today_paid
     FROM feriwala_withdrawals
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3 AND date = $4::date`,
    [company_id, godown_id, vendor_id, date]
  );

  const previousBalance = Number(prevPurchRes.rows[0].prev_purchase) - Number(prevPaidRes.rows[0].prev_paid);
  const todayPurchase = Number(todayPurchaseRes.rows[0].today_purchase);
  const todayPaid = Number(todayPaidRes.rows[0].today_paid);
  const currentBalance = previousBalance + todayPurchase - todayPaid;
  const existing = await client.query(
    `SELECT id FROM feriwala_daily_balances
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3 AND date=$4::date LIMIT 1`,
    [company_id, godown_id, vendor_id, date]
  );

  if (existing.rowCount) {
    await client.query(
      `UPDATE feriwala_daily_balances
       SET previous_balance=$1, purchase_amount=$2, paid_amount=$3,
           current_balance=$4, balance=$4
       WHERE id=$5`,
      [previousBalance, todayPurchase, todayPaid, currentBalance, existing.rows[0].id]
    );
    return;
  }

  await client.query(
    `INSERT INTO feriwala_daily_balances
     (id, company_id, godown_id, vendor_id, date, previous_balance,
      purchase_amount, paid_amount, current_balance, balance, created_at)
     VALUES ($1,$2,$3,$4,$5::date,$6,$7,$8,$9,$9,NOW())`,
    [randomUUID(), company_id, godown_id, vendor_id, date, previousBalance, todayPurchase, todayPaid, currentBalance]
  );
}

async function insertScraps(client, feriwalaId, vendorId, scraps) {
  let totalAmount = 0;

  for (const scrap of scraps) {
    let material;
    let rate;

    if (scrap.scrap_type_id) {
      const rateResult = await client.query(
        `SELECT vr.vendor_rate, st.material_type
         FROM vendor_rates vr
         JOIN scrap_types st ON st.id=vr.scrap_type_id
         WHERE vr.vendor_id=$1 AND vr.scrap_type_id=$2`,
        [vendorId, scrap.scrap_type_id]
      );
      if (rateResult.rowCount === 0) {
        throw new ValidationError(`Vendor has no rate for scrap_type_id: ${scrap.scrap_type_id}`);
      }
      material = rateResult.rows[0].material_type;
      const providedRate = scrap.rate !== undefined && scrap.rate !== null && scrap.rate !== "" ? numericValue(scrap.rate, "rate") : null;
      rate = providedRate ?? numericValue(rateResult.rows[0].vendor_rate, "vendor rate");
    } else if (scrap.material) {
      material = String(scrap.material).trim();
      if (!material) throw new ValidationError("Invalid scrap entry: missing scrap_type_id or material");
      if (scrap.rate === undefined || scrap.rate === null || scrap.rate === "") {
        throw new ValidationError(`Rate required for new material: ${material}`);
      }
      rate = numericValue(scrap.rate, "rate");
    } else {
      throw new ValidationError("Invalid scrap entry: missing scrap_type_id or material");
    }

    const weight = numericValue(scrap.weight, "weight");
    const amount = Number((rate * weight).toFixed(2));
    totalAmount += amount;
    await client.query(
      `INSERT INTO feriwala_scraps (id, feriwala_id, material, weight, rate, amount)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [randomUUID(), feriwalaId, material, weight, rate, amount]
    );
  }

  return totalAmount;
}

export async function addPurchase({ company_id, godown_id, vendor_id, scraps }) {
  requireScraps(scraps);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const vendorResult = await client.query(
      `SELECT name AS vendor_name FROM vendors WHERE id=$1`,
      [vendor_id]
    );
    if (vendorResult.rowCount === 0) throw new NotFoundError("Vendor not found");

    const feriwalaId = randomUUID();
    await client.query(
      `INSERT INTO feriwala_records
       (id, company_id, godown_id, vendor_id, date, total_amount, created_at)
       VALUES ($1,$2,$3,$4,CURRENT_DATE,0,NOW())`,
      [feriwalaId, company_id, godown_id, vendor_id]
    );

    const totalAmount = await insertScraps(client, feriwalaId, vendor_id, scraps);
    await client.query(`UPDATE feriwala_records SET total_amount=$1 WHERE id=$2`, [totalAmount, feriwalaId]);
    await upsertDailyBalance(client, company_id, godown_id, vendor_id, currentDate());
    await client.query("COMMIT");

    return {
      feriwala_id: feriwalaId,
      totalAmount,
      vendor: vendorResult.rows[0].vendor_name,
      message: "Feriwala purchase added successfully",
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listPurchases({ company_id, godown_id }) {
  const mainResult = await pool.query(
    `SELECT fr.id, fr.date, fr.company_id, fr.godown_id, fr.vendor_id,
            fr.total_amount, v.name AS vendor_name
     FROM feriwala_records fr
     LEFT JOIN vendors v ON v.id=fr.vendor_id
     WHERE fr.company_id=$1 AND fr.godown_id=$2
     ORDER BY fr.date DESC`,
    [company_id, godown_id]
  );

  for (const record of mainResult.rows) {
    const scrapsResult = await pool.query(
      `SELECT fs.material AS material_name, fs.weight, fs.rate, fs.amount
       FROM feriwala_scraps fs WHERE fs.feriwala_id=$1`,
      [record.id]
    );
    record.scraps = scrapsResult.rows;
  }
  return mainResult.rows;
}

export async function recordWithdrawal({ company_id, godown_id, vendor_id, amount, date, note, mode = "cash" }) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const withdrawalId = randomUUID();
    await client.query(
      `INSERT INTO feriwala_withdrawals
       (id, company_id, godown_id, vendor_id, amount, date, note, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`,
      [withdrawalId, company_id, godown_id, vendor_id, amount, date, note || ""]
    );
    await upsertDailyBalance(client, company_id, godown_id, vendor_id, date || currentDate());

    const rokadiType = mode === "cash" ? "cash" : "bank";
    const accountResult = await client.query(
      `SELECT id FROM rokadi_accounts
       WHERE company_id=$1 AND godown_id=$2 AND account_type=$3 LIMIT 1`,
      [company_id, godown_id, rokadiType]
    );

    if (accountResult.rowCount) {
      const accountId = accountResult.rows[0].id;
      const vendorResult = await client.query(`SELECT name FROM vendors WHERE id=$1`, [vendor_id]);
      const vendorName = vendorResult.rows[0]?.name;
      const metadata = {
        source: "feriwala",
        vendor_id,
        withdrawal_id: withdrawalId,
        note: vendorName ? `Payment to ${vendorName}` : null,
      };
      await client.query(
        `INSERT INTO rokadi_transactions
         (id, company_id, godown_id, account_id, type, amount, category, reference, metadata, created_at)
         VALUES ($1,$2,$3,$4,'debit',$5,'feriwala',$6,$7::jsonb,NOW())`,
        [randomUUID(), company_id, godown_id, accountId, amount, `feriwala_withdrawal:${withdrawalId}`, JSON.stringify(metadata)]
      );
      await client.query(`UPDATE rokadi_accounts SET balance=balance-$1 WHERE id=$2`, [amount, accountId]);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function computeBalance(client, company_id, godown_id, vendor_id, date) {
  const purchases = await client.query(
    `SELECT COALESCE(SUM(total_amount),0) AS maal
     FROM feriwala_records
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3
       AND ($4::date IS NULL OR date <= $4::date)`,
    [company_id, godown_id, vendor_id, date || null]
  );
  const withdrawals = await client.query(
    `SELECT COALESCE(SUM(amount),0) AS withdrawal
     FROM feriwala_withdrawals
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3
       AND ($4::date IS NULL OR date <= $4::date)`,
    [company_id, godown_id, vendor_id, date || null]
  );
  return Number(withdrawals.rows[0].withdrawal) - Number(purchases.rows[0].maal);
}

export async function getBalance({ company_id, godown_id, vendor_id, date }) {
  return computeBalance(pool, company_id, godown_id, vendor_id, date);
}

export async function listBalances({ company_id, godown_id, date }) {
  const vendors = await pool.query(
    `SELECT DISTINCT v.id, v.name AS vendor_name
     FROM vendors v JOIN vendor_rates vr ON vr.vendor_id=v.id
     ORDER BY v.name ASC`
  );
  const balances = [];
  for (const vendor of vendors.rows) {
    balances.push({
      vendor_id: vendor.id,
      vendor_name: vendor.vendor_name,
      balance: await computeBalance(pool, company_id, godown_id, vendor.id, date),
    });
  }
  return balances;
}

export async function getLedger({ company_id, godown_id, vendor_id }) {
  const purchases = await pool.query(
    `SELECT fr.date, 'purchase' AS type,
            string_agg(fs.material || ' (' || fs.weight || 'kg × ₹' || fs.rate || ')', E'\n') AS description,
            fr.total_amount AS amount
     FROM feriwala_records fr
     JOIN feriwala_scraps fs ON fs.feriwala_id=fr.id
     WHERE fr.company_id=$1 AND fr.godown_id=$2 AND fr.vendor_id=$3
     GROUP BY fr.id, fr.date, fr.total_amount`,
    [company_id, godown_id, vendor_id]
  );
  const payments = await pool.query(
    `SELECT fw.date, 'payment' AS type, COALESCE(fw.note, 'Payment') AS description, fw.amount
     FROM feriwala_withdrawals fw
     WHERE fw.company_id=$1 AND fw.godown_id=$2 AND fw.vendor_id=$3`,
    [company_id, godown_id, vendor_id]
  );
  const merged = [...purchases.rows, ...payments.rows].sort(
    (a, b) => new Date(a.date) - new Date(b.date)
  );
  let runningBalance = 0;
  const ledger = merged.map((row) => {
    runningBalance += row.type === "purchase" ? -Number(row.amount) : Number(row.amount);
    return { ...row, balance: runningBalance };
  });
  return { ledger, outstanding: runningBalance };
}
