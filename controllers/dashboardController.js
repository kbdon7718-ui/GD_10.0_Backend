import { getOverviewData } from "../models/dashboardModel.js";

const safe = (value, fallback = 0) =>
  value === null || value === undefined ? fallback : value;
const period = (row = {}) => ({
  today: safe(row.today), month: safe(row.month), all_time: safe(row.all_time),
});

export async function getOverview(req, res, next) {
  try {
    const raw = await getOverviewData(req.query);
    const analytics = {
      scrap_in: period(raw.scrapIn),
      scrap_out: period(raw.scrapOut),
      expenses: period(raw.expenses),
      truck: period(raw.truck),
      feriwala: period(raw.feriwala),
      kabadiwala: period(raw.kabadiwala),
      labour: period(raw.labour),
      cash: { rokadi: safe(raw.cash?.cash), bank: safe(raw.cash?.bank) },
      scrap_by_material: raw.materialToday || [],
      scrap_by_material_month: raw.materialMonth || [],
      scrap_by_material_all_time: raw.materialAll || [],
      scrap_by_source_today: raw.sourceToday || [],
      scrap_by_source_month: raw.sourceMonth || [],
      scrap_by_source_all_time: raw.sourceAll || [],
      expense_summary: (raw.expenseSummary || []).map((row) => ({
        category: row.category,
        payments: Number(row.payments),
        total: Number(row.total),
      })),
    };
    res.json({ success: true, data: { analytics } });
  } catch (err) { next(err); }
}
