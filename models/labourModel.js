import { pool } from "../config/db.js";
import { NotFoundError, ValidationError } from "../middleware/errorHandler.js";

async function withTransaction(work) {
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const result = await work(client);
    await client.query("COMMIT");
    transactionOpen = false;
    return result;
  } catch (err) {
    if (transactionOpen) await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function addLabour(input) {
  const { company_id, godown_id, name, contact, role, worker_type,
    daily_wage, monthly_salary, per_kg_rate, status = "Active", created_by } = input;
  return withTransaction(async (client) => {
    const result = await client.query(
      `INSERT INTO labour
       (id, company_id, godown_id, name, contact, role, worker_type, daily_wage, monthly_salary, per_kg_rate, status, created_by, created_at)
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
       RETURNING *;`,
      [company_id, godown_id, name, contact || null, role || null,
        worker_type || "Labour", daily_wage || 0, monthly_salary || 0,
        per_kg_rate || 0, status, created_by || null]
    );
    return result.rows[0];
  });
}

export async function listLabour({ company_id, godown_id }) {
  const result = await pool.query(
    `SELECT l.*,
       COALESCE(SUM(w.amount), 0) AS total_withdrawn,
       COALESCE(SUM(s.amount), 0) AS total_salary_earned
     FROM labour l
     LEFT JOIN labour_withdrawals w ON l.id = w.labour_id
     LEFT JOIN labour_salary s ON l.id = s.labour_id
     WHERE l.company_id = $1 AND l.godown_id = $2
     GROUP BY l.id
     ORDER BY l.created_at DESC;`,
    [company_id, godown_id]
  );
  return result.rows;
}

export async function markAttendance({ company_id, godown_id, labour_id, date, status }) {
  return withTransaction(async (client) => {
    if (status.toLowerCase() !== "present") return;

    const exists = await client.query(
      `SELECT id FROM attendance WHERE labour_id=$1 AND date=$2`,
      [labour_id, date]
    );
    if (exists.rowCount > 0) {
      throw new ValidationError("Attendance already marked");
    }

    await client.query(
      `INSERT INTO attendance
       (id, company_id, godown_id, labour_id, date, status, created_at)
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, 'Present', NOW());`,
      [company_id, godown_id, labour_id, date]
    );
    const wage = await client.query(
      `SELECT daily_wage FROM labour WHERE id=$1`,
      [labour_id]
    );
    const dailyWage = wage.rows[0]?.daily_wage || 0;
    await client.query(
      `INSERT INTO labour_salary (id, company_id, godown_id, labour_id, date, amount, paid, created_at)
       SELECT uuid_generate_v4(), $1, $2, $3, $4, $5, false, NOW()
       WHERE NOT EXISTS (
         SELECT 1 FROM labour_salary WHERE labour_id = $3 AND date = $4
       );`,
      [company_id, godown_id, labour_id, date, dailyWage]
    );
  });
}

export async function getAttendanceByDate({ company_id, godown_id, date }) {
  const result = await pool.query(
    `SELECT labour_id, status
     FROM attendance
     WHERE company_id = $1 AND godown_id = $2 AND date = $3::date;`,
    [company_id, godown_id, date]
  );
  return result.rows;
}

export async function recordWithdrawal({ company_id, godown_id, labour_id, date, amount, mode }) {
  await pool.query(
    `INSERT INTO labour_withdrawals
     (id, company_id, godown_id, labour_id, date, amount, mode, created_at)
     VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, NOW());`,
    [company_id, godown_id, labour_id, date, amount, mode || "cash"]
  );
}

export async function getSalarySummary({ company_id, godown_id }) {
  const result = await pool.query(
    `SELECT l.id AS labour_id, l.name AS labour_name, l.daily_wage,
       l.created_at AS joining_date,
       COALESCE((SELECT COUNT(*) FROM attendance WHERE labour_id = l.id), 0) AS present_days,
       COALESCE((SELECT SUM(amount) FROM labour_salary WHERE labour_id = l.id), 0) AS total_earned,
       COALESCE((SELECT SUM(amount) FROM labour_withdrawals WHERE labour_id = l.id), 0) AS total_paid,
       (COALESCE((SELECT SUM(amount) FROM labour_salary WHERE labour_id = l.id), 0)
        - COALESCE((SELECT SUM(amount) FROM labour_withdrawals WHERE labour_id = l.id), 0)) AS net_balance
     FROM labour l
     WHERE l.company_id = $1 AND l.godown_id = $2 AND l.worker_type = 'Labour'
     ORDER BY l.name;`,
    [company_id, godown_id]
  );
  return result.rows;
}

export async function updateLabour(labour_id, input) {
  const { name, contact, role, daily_wage, monthly_salary, per_kg_rate, status } = input;
  return withTransaction(async (client) => {
    const result = await client.query(
      `UPDATE labour
       SET name = $1, contact = $2, role = $3, daily_wage = $4,
           monthly_salary = $5, per_kg_rate = $6, status = COALESCE($7, status)
       WHERE id = $8
       RETURNING *;`,
      [name, contact, role, daily_wage || 0, monthly_salary || 0,
        per_kg_rate || 0, status, labour_id]
    );
    if (result.rowCount === 0) throw new NotFoundError("Labour not found");
    return result.rows[0];
  });
}

export async function deleteLabour(labour_id) {
  return withTransaction(async (client) => {
    const result = await client.query(
      `DELETE FROM labour WHERE id = $1 RETURNING id`,
      [labour_id]
    );
    if (result.rowCount === 0) throw new NotFoundError("Labour not found");
  });
}

export async function getLabourHistory({ labour_id, company_id, godown_id }) {
  const client = await pool.connect();
  try {
    const labourCheck = await client.query(
      `SELECT id, name, role, contact, daily_wage, monthly_salary
       FROM labour WHERE id = $1 AND company_id = $2 AND godown_id = $3`,
      [labour_id, company_id, godown_id]
    );
    if (labourCheck.rowCount === 0) throw new NotFoundError("Labour not found");

    const salaryQuery = await client.query(
      `SELECT id, date, amount, paid, 'Salary' as entry_type,
              CASE WHEN paid = true THEN 'Paid' ELSE 'Pending' END as mode, created_at
       FROM labour_salary
       WHERE labour_id = $1 AND company_id = $2 AND godown_id = $3
       ORDER BY date DESC, created_at DESC`,
      [labour_id, company_id, godown_id]
    );
    const withdrawalQuery = await client.query(
      `SELECT id, date, amount, 'Payment' as entry_type,
              CASE WHEN mode IS NOT NULL THEN mode ELSE 'Cash' END as mode, created_at
       FROM labour_withdrawals
       WHERE labour_id = $1 AND company_id = $2 AND godown_id = $3
       ORDER BY date DESC, created_at DESC`,
      [labour_id, company_id, godown_id]
    );

    const allEntries = [
      ...salaryQuery.rows.map((entry) => ({ ...entry, source: "salary",
        label: "Salary Credited", remarks: entry.remarks || "",
        mode: entry.mode || "N/A", type: "credit" })),
      ...withdrawalQuery.rows.map((entry) => ({ ...entry, source: "withdrawal",
        label: "Withdrawal", remarks: entry.remarks || "",
        mode: entry.mode || "Cash", type: "debit" })),
    ];
    allEntries.sort((a, b) => new Date(a.date) - new Date(b.date));

    let totalEarned = 0;
    let totalPaid = 0;
    let runningBalance = 0;
    const entries = allEntries.map((entry) => {
      const amount = parseFloat(entry.amount) || 0;
      if (entry.type === "credit") {
        totalEarned += amount;
        runningBalance += amount;
      } else if (entry.type === "debit") {
        totalPaid += amount;
        runningBalance -= amount;
      }
      return { ...entry, running_balance: runningBalance };
    });
    entries.sort((a, b) => new Date(b.date) - new Date(a.date));

    return {
      entries,
      totals: { total_earned: totalEarned, total_paid: totalPaid,
        remaining: totalEarned - totalPaid },
      labour: labourCheck.rows[0],
    };
  } finally {
    client.release();
  }
}
