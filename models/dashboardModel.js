import { pool } from "../config/db.js";

const scoped = (sql, company_id, godown_id) =>
  pool.query(sql, [company_id, godown_id]);

export async function getOverviewData({ company_id, godown_id }) {
  const periodSum = (table, value, dateColumn = "date") => `SELECT
    COALESCE(SUM(NULLIF(${value}::text,'')::numeric) FILTER (WHERE ${dateColumn}::date=CURRENT_DATE),0) AS today,
    COALESCE(SUM(NULLIF(${value}::text,'')::numeric) FILTER (WHERE ${dateColumn}>=date_trunc('month',CURRENT_DATE)),0) AS month,
    COALESCE(SUM(NULLIF(${value}::text,'')::numeric),0) AS all_time
    FROM ${table} WHERE company_id=$1 AND godown_id=$2`;
  const periodCount = (table, dateColumn = "date") => `SELECT
    COUNT(*) FILTER (WHERE ${dateColumn}::date=CURRENT_DATE) AS today,
    COUNT(*) FILTER (WHERE ${dateColumn}>=date_trunc('month',CURRENT_DATE)) AS month,
    COUNT(*) AS all_time FROM ${table} WHERE company_id=$1 AND godown_id=$2`;

  const materialQuery = (period = "") => `SELECT mii.material,
    COALESCE(SUM(NULLIF(mii.weight::text,'')::numeric),0) AS weight
    FROM maal_in_items mii JOIN maal_in mi ON mi.id=mii.maal_in_id
    WHERE mi.company_id=$1 AND mi.godown_id=$2 ${period}
    GROUP BY mii.material ORDER BY mii.material`;
  const sourceQuery = (period = "") => `SELECT
    COALESCE(NULLIF(mi.source,''),'unknown') AS source,
    COALESCE(SUM(NULLIF(mii.weight::text,'')::numeric),0) AS weight
    FROM maal_in_items mii JOIN maal_in mi ON mi.id=mii.maal_in_id
    WHERE mi.company_id=$1 AND mi.godown_id=$2 ${period}
    GROUP BY COALESCE(NULLIF(mi.source,''),'unknown')
    ORDER BY COALESCE(NULLIF(mi.source,''),'unknown')`;
  const calls = [
    scoped(`SELECT
      COALESCE(SUM(NULLIF(mii.weight::text,'')::numeric) FILTER (WHERE mi.date::date=CURRENT_DATE),0) AS today,
      COALESCE(SUM(NULLIF(mii.weight::text,'')::numeric) FILTER (WHERE mi.date>=date_trunc('month',CURRENT_DATE)),0) AS month,
      COALESCE(SUM(NULLIF(mii.weight::text,'')::numeric),0) AS all_time
      FROM maal_in_items mii JOIN maal_in mi ON mi.id=mii.maal_in_id
      WHERE mi.company_id=$1 AND mi.godown_id=$2`, company_id, godown_id),
    scoped(periodSum("maal_out", "weight"), company_id, godown_id),
    scoped(periodSum("expenses", "amount"), company_id, godown_id),
    scoped(periodCount("truck_transactions"), company_id, godown_id),
    scoped(periodCount("feriwala_records"), company_id, godown_id),
    scoped(periodCount("kabadiwala_records"), company_id, godown_id),
    scoped(periodCount("labour", "created_at"), company_id, godown_id),
    scoped(`SELECT
      COALESCE(SUM(NULLIF(balance::text,'')::numeric) FILTER (WHERE account_type='cash'),0) AS cash,
      COALESCE(SUM(NULLIF(balance::text,'')::numeric) FILTER (WHERE account_type='bank'),0) AS bank
      FROM rokadi_accounts WHERE company_id=$1 AND godown_id=$2`, company_id, godown_id),
    scoped(materialQuery("AND mi.date::date=CURRENT_DATE"), company_id, godown_id),
    scoped(materialQuery("AND mi.date>=date_trunc('month',CURRENT_DATE)"), company_id, godown_id),
    scoped(materialQuery(), company_id, godown_id),
    scoped(sourceQuery("AND mi.date::date=CURRENT_DATE"), company_id, godown_id),
    scoped(sourceQuery("AND mi.date>=date_trunc('month',CURRENT_DATE)"), company_id, godown_id),
    scoped(sourceQuery(), company_id, godown_id),
    scoped(`SELECT category, COUNT(*) AS payments,
      COALESCE(SUM(NULLIF(amount::text,'')::numeric),0) AS total
      FROM expenses WHERE company_id=$1 AND godown_id=$2
      AND date>=date_trunc('month',CURRENT_DATE)
      GROUP BY category ORDER BY total DESC`, company_id, godown_id),
  ];

  const results = await Promise.all(calls);
  const [scrapIn, scrapOut, expenses, truck, feriwala, kabadiwala, labour,
    cash, materialToday, materialMonth, materialAll, sourceToday, sourceMonth,
    sourceAll, expenseSummary] = results;
  return {
    scrapIn: scrapIn.rows[0], scrapOut: scrapOut.rows[0],
    expenses: expenses.rows[0], truck: truck.rows[0],
    feriwala: feriwala.rows[0], kabadiwala: kabadiwala.rows[0],
    labour: labour.rows[0], cash: cash.rows[0],
    materialToday: materialToday.rows, materialMonth: materialMonth.rows,
    materialAll: materialAll.rows, sourceToday: sourceToday.rows,
    sourceMonth: sourceMonth.rows, sourceAll: sourceAll.rows,
    expenseSummary: expenseSummary.rows,
  };
}
