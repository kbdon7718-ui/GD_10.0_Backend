const scope = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
};

export const addLabourSchema = {
  ...scope,
  name: { type: "string", required: true, nonEmpty: true },
  contact: { type: "string" }, role: { type: "string" },
  worker_type: { type: "string" }, daily_wage: {}, monthly_salary: {},
  per_kg_rate: {}, status: { type: "string" }, created_by: { type: "uuid" },
};
export const labourScopeQuerySchema = { ...scope };
export const markAttendanceSchema = {
  ...scope, labour_id: { type: "uuid", required: true },
  date: { type: "date", required: true },
  status: { type: "string", required: true, nonEmpty: true },
};
export const attendanceByDateQuerySchema = {
  ...scope, date: { type: "date", required: true },
};
export const withdrawLabourSchema = {
  ...scope, labour_id: { type: "uuid", required: true },
  date: { type: "date", required: true }, amount: { type: "number", required: true },
  mode: { type: "string" },
};
export const updateLabourSchema = {
  name: { type: "string", required: true, nonEmpty: true },
  contact: { type: "string" }, role: { type: "string" }, daily_wage: {},
  monthly_salary: {}, per_kg_rate: {}, status: { type: "string" },
};
export const labourIdParamsSchema = {
  labour_id: { type: "string", required: true, nonEmpty: true },
};
export const labourHistoryQuerySchema = { ...scope };
