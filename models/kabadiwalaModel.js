import { randomUUID } from "crypto";
import { pool } from "../config/db.js";
import { NotFoundError, ValidationError } from "../middleware/errorHandler.js";

function currentDate() {
  return new Date().toISOString().split("T")[0];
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

async function getVendorName(client, vendorId) {
  const result = await client.query(`SELECT name FROM vendors WHERE id=$1`, [vendorId]);
  if (result.rowCount === 0 || !result.rows[0]) throw new NotFoundError("Vendor not found");
  return result.rows[0].name;
}

async function getRokadiAccountId(client, companyId, godownId, accountType) {
  const result = await client.query(
    `SELECT id FROM rokadi_accounts
     WHERE company_id=$1 AND godown_id=$2 AND account_type=$3 LIMIT 1`,
    [companyId, godownId, accountType]
  );
  if (result.rowCount === 0 || !result.rows[0]) {
    throw new NotFoundError(`Rokadi ${accountType} account not found`);
  }
  return result.rows[0].id;
}

async function upsertDailyBalance(client, company_id, godown_id, vendor_id, date) {
  const prevPurchRes = await client.query(
    `SELECT COALESCE(SUM(total_amount),0) AS prev_purchase
     FROM kabadiwala_records
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3 AND date < $4::date`,
    [company_id, godown_id, vendor_id, date]
  );
  const prevPaidRes = await client.query(
    `SELECT COALESCE(SUM(p.amount),0) AS prev_paid
     FROM kabadiwala_records kr
     JOIN kabadiwala_payments p ON p.kabadiwala_id=kr.id
     WHERE kr.company_id=$1 AND kr.godown_id=$2 AND kr.vendor_id=$3 AND p.date < $4::date`,
    [company_id, godown_id, vendor_id, date]
  );
  const todayPurchaseRes = await client.query(
    `SELECT COALESCE(SUM(total_amount),0) AS today_purchase
     FROM kabadiwala_records
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3 AND date = $4::date`,
    [company_id, godown_id, vendor_id, date]
  );
  const todayPaidRes = await client.query(
    `SELECT COALESCE(SUM(p.amount),0) AS today_paid
     FROM kabadiwala_records kr
     JOIN kabadiwala_payments p ON p.kabadiwala_id=kr.id
     WHERE kr.company_id=$1 AND kr.godown_id=$2 AND kr.vendor_id=$3 AND p.date = $4::date`,
    [company_id, godown_id, vendor_id, date]
  );

  const previousBalance = Number(prevPurchRes.rows[0].prev_purchase) - Number(prevPaidRes.rows[0].prev_paid);
  const todayPurchase = Number(todayPurchaseRes.rows[0].today_purchase);
  const todayPaid = Number(todayPaidRes.rows[0].today_paid);
  const currentBalance = previousBalance + todayPurchase - todayPaid;
  const existing = await client.query(
    `SELECT id FROM kabadiwala_daily_balance
     WHERE company_id=$1 AND godown_id=$2 AND vendor_id=$3 AND date=$4::date LIMIT 1`,
    [company_id, godown_id, vendor_id, date]
  );

  if (existing.rowCount) {
    await client.query(
      `UPDATE kabadiwala_daily_balance
       SET previous_balance=$1, purchase_amount=$2, paid_amount=$3,
           current_balance=$4, updated_at=NOW()
       WHERE id=$5`,
      [previousBalance, todayPurchase, todayPaid, currentBalance, existing.rows[0].id]
    );
    return;
  }

  await client.query(
    `INSERT INTO kabadiwala_daily_balance
     (id, company_id, godown_id, vendor_id, date, previous_balance,
      purchase_amount, paid_amount, current_balance, created_at, updated_at)
     VALUES (uuid_generate_v4(),$1,$2,$3,$4::date,$5,$6,$7,$8,NOW(),NOW())`,
    [company_id, godown_id, vendor_id, date, previousBalance, todayPurchase, todayPaid, currentBalance]
  );
}

async function insertScraps(client, kabadiwalaId, vendorId, scraps) {
  let totalAmount = 0;
  for (const scrap of scraps) {
    let material;
    let rate;
    let scrapTypeId = null;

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
      scrapTypeId = scrap.scrap_type_id;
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
      `INSERT INTO kabadiwala_scraps
       (id, kabadiwala_id, scrap_type_id, material, weight, rate, amount)
       VALUES (uuid_generate_v4(),$1,$2,$3,$4,$5,$6)`,
      [kabadiwalaId, scrapTypeId, material, weight, rate, amount]
    );
  }
  return totalAmount;
}

export async function addPurchase(input) {
  const {
    company_id,
    godown_id,
    vendor_id,
    scraps,
    payment_amount = 0,
    payment_mode = "cash",
    note = "",
    date = currentDate(),
  } = input;
  requireScraps(scraps);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const vendorName = await getVendorName(client, vendor_id);
    const mainResult = await client.query(
      `INSERT INTO kabadiwala_records
       (id, company_id, godown_id, vendor_id, kabadiwala_name,
        date, total_amount, payment_mode, payment_status, created_at)
       VALUES (uuid_generate_v4(),$1,$2,$3,$4,$5,0,$6,'pending',NOW())
       RETURNING id`,
      [company_id, godown_id, vendor_id, vendorName, date, payment_mode]
    );
    const kabadiwalaId = mainResult.rows[0].id;
    const totalAmount = await insertScraps(client, kabadiwalaId, vendor_id, scraps);
    await client.query(`UPDATE kabadiwala_records SET total_amount=$1 WHERE id=$2`, [totalAmount, kabadiwalaId]);

    const paid = numericValue(payment_amount, "payment_amount");
    if (paid > 0) {
      const paymentResult = await client.query(
        `INSERT INTO kabadiwala_payments
         (id, kabadiwala_id, amount, mode, note, date, created_at)
         VALUES (uuid_generate_v4(),$1,$2,$3,$4,$5,NOW()) RETURNING id`,
        [kabadiwalaId, paid, payment_mode, note, date]
      );
      const paymentId = paymentResult.rows[0].id;
      const accountType = payment_mode.toLowerCase() === "cash" ? "cash" : "bank";
      const accountId = await getRokadiAccountId(client, company_id, godown_id, accountType);
      const metadata = {
        source: "kabadiwala",
        kabadiwala_id: kabadiwalaId,
        payment_id: paymentId,
        vendor_id,
        note: `Payment to ${vendorName}`,
      };
      await client.query(
        `INSERT INTO rokadi_transactions
         (id, company_id, godown_id, account_id, type, amount, category, reference, metadata, created_at)
         VALUES ($1,$2,$3,$4,'debit',$5,'kabadiwala',$6,$7::jsonb,NOW())`,
        [randomUUID(), company_id, godown_id, accountId, paid, `kabadiwala_payment:${paymentId}`, JSON.stringify(metadata)]
      );
      await client.query(`UPDATE rokadi_accounts SET balance=balance-$1 WHERE id=$2`, [paid, accountId]);
    }

    await upsertDailyBalance(client, company_id, godown_id, vendor_id, date);
    await client.query("COMMIT");
    return { kabadi_id: kabadiwalaId };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function recordPayment(input) {
  const {
    company_id,
    godown_id,
    vendor_id,
    amount,
    mode = "cash",
    note = "",
    date = currentDate(),
  } = input;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const vendorName = await getVendorName(client, vendor_id);
    const placeholder = await client.query(
      `INSERT INTO kabadiwala_records
       (id, company_id, godown_id, vendor_id, kabadiwala_name,
        date, total_amount, payment_mode, payment_status, created_at)
       VALUES (uuid_generate_v4(),$1,$2,$3,$4,$5,0,$6,'paid',NOW()) RETURNING id`,
      [company_id, godown_id, vendor_id, vendorName, date, mode]
    );
    const kabadiwalaId = placeholder.rows[0].id;
    const paymentResult = await client.query(
      `INSERT INTO kabadiwala_payments
       (id, kabadiwala_id, amount, mode, note, date, created_at)
       VALUES (uuid_generate_v4(),$1,$2,$3,$4,$5,NOW()) RETURNING id`,
      [kabadiwalaId, amount, mode, note, date]
    );
    const paymentId = paymentResult.rows[0].id;
    const accountType = mode === "cash" ? "cash" : "bank";
    const accountId = await getRokadiAccountId(client, company_id, godown_id, accountType);
    const metadata = {
      source: "kabadiwala",
      kabadiwala_id: kabadiwalaId,
      payment_id: paymentId,
      vendor_id,
      note: `Payment to ${vendorName}`,
    };
    await client.query(
      `INSERT INTO rokadi_transactions
       (id, company_id, godown_id, account_id, type, amount, category, reference, metadata, created_at)
       VALUES ($1,$2,$3,$4,'debit',$5,'kabadiwala',$6,$7::jsonb,NOW())`,
      [randomUUID(), company_id, godown_id, accountId, amount, `kabadiwala_payment:${paymentId}`, JSON.stringify(metadata)]
    );
    await client.query(`UPDATE rokadi_accounts SET balance=balance-$1 WHERE id=$2`, [amount, accountId]);
    await upsertDailyBalance(client, company_id, godown_id, vendor_id, date);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listBalances({ company_id, godown_id, date = currentDate() }) {
  const result = await pool.query(
    `SELECT d.vendor_id, v.name AS vendor_name, d.previous_balance,
            d.purchase_amount, d.paid_amount, d.current_balance
     FROM kabadiwala_daily_balance d
     JOIN vendors v ON v.id=d.vendor_id
     WHERE d.company_id=$1 AND d.godown_id=$2 AND d.date=$3::date
     ORDER BY v.name`,
    [company_id, godown_id, date]
  );
  return result.rows.map((row) => {
    const currentBalance = -Number(row.current_balance || 0);
    return {
      vendor_id: row.vendor_id,
      vendor_name: row.vendor_name,
      previous_balance: -Number(row.previous_balance || 0),
      today_purchase: Number(row.purchase_amount || 0),
      today_paid: Number(row.paid_amount || 0),
      current_balance: currentBalance,
      balance: currentBalance,
    };
  });
}

export async function getLedger({ company_id, godown_id, vendor_id }) {
  const purchases = await pool.query(
    `SELECT kr.date, 'purchase' AS type,
            string_agg(ks.material || ' (' || ks.weight || 'kg × ₹' || ks.rate || ')', E'\n') AS description,
            kr.total_amount AS amount
     FROM kabadiwala_records kr
     JOIN kabadiwala_scraps ks ON ks.kabadiwala_id=kr.id
     WHERE kr.company_id=$1 AND kr.godown_id=$2 AND kr.vendor_id=$3
     GROUP BY kr.id, kr.date, kr.total_amount`,
    [company_id, godown_id, vendor_id]
  );
  const payments = await pool.query(
    `SELECT p.date, 'payment' AS type,
            COALESCE(NULLIF(p.note, ''), 'Payment') AS description, p.amount AS amount
     FROM kabadiwala_payments p
     JOIN kabadiwala_records kr ON kr.id=p.kabadiwala_id
     WHERE kr.company_id=$1 AND kr.godown_id=$2 AND kr.vendor_id=$3`,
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

export async function ownerList({ company_id, godown_id }) {
  const result = await pool.query(
    `SELECT kr.date, v.name AS kabadi_name, ks.material, ks.weight, ks.rate, ks.amount
     FROM kabadiwala_records kr
     JOIN kabadiwala_scraps ks ON ks.kabadiwala_id=kr.id
     JOIN vendors v ON v.id=kr.vendor_id
     WHERE kr.company_id=$1 AND kr.godown_id=$2
     ORDER BY kr.date ASC`,
    [company_id, godown_id]
  );
  return result.rows;
}

export async function listPurchases({ company_id, godown_id }) {
  const mainResult = await pool.query(
    `SELECT kr.id, kr.date, kr.company_id, kr.godown_id, kr.vendor_id,
            kr.kabadiwala_name, kr.total_amount, kr.payment_status,
            v.name AS vendor_name
     FROM kabadiwala_records kr
     LEFT JOIN vendors v ON v.id=kr.vendor_id
     WHERE kr.company_id=$1 AND kr.godown_id=$2
     ORDER BY kr.date DESC`,
    [company_id, godown_id]
  );
  for (const record of mainResult.rows) {
    const scrapsResult = await pool.query(
      `SELECT material, weight, rate, amount
       FROM kabadiwala_scraps WHERE kabadiwala_id=$1`,
      [record.id]
    );
    record.scraps = scrapsResult.rows;
  }
  return mainResult.rows;
}
