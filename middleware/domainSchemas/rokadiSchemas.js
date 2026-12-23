const requiredUuid = { type: "uuid", required: true };
const optionalString = { type: "string" };
const positiveAmount = {
  type: "number",
  required: true,
  min: 0,
  exclusiveMin: true,
};

export const rokadiScopeQuerySchema = {
  company_id: requiredUuid,
  godown_id: requiredUuid,
};

export const addManualRokadiSchema = {
  company_id: requiredUuid,
  godown_id: requiredUuid,
  account_id: requiredUuid,
  type: { type: "string", required: true, nonEmpty: true },
  amount: positiveAmount,
  category: optionalString,
  reference: optionalString,
  created_by: { type: "uuid" },
  date: { type: "date" },
};

export const debitRokadiSchema = {
  company_id: requiredUuid,
  godown_id: requiredUuid,
  amount: positiveAmount,
  payment_mode: { type: "string", required: true, nonEmpty: true },
  category: optionalString,
  reference: optionalString,
  date: { type: "date" },
};

export const addRokadiTransactionSchema = {
  company_id: requiredUuid,
  godown_id: requiredUuid,
  account_id: requiredUuid,
  related_account_id: { type: "uuid" },
  type: { type: "string", required: true, nonEmpty: true },
  amount: positiveAmount,
  category: optionalString,
  reference: optionalString,
  created_by: { type: "uuid" },
  date: { type: "date" },
};
