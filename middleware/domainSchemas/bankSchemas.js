const requiredUuid = { type: "uuid", required: true };

export const bankAccountsQuerySchema = {
  company_id: requiredUuid,
  godown_id: requiredUuid,
};

export const bankStatementQuerySchema = {
  company_id: requiredUuid,
  godown_id: requiredUuid,
  account_id: { type: "uuid" },
};

export const bankTransactionSchema = {
  company_id: requiredUuid,
  godown_id: requiredUuid,
  account_id: requiredUuid,
  amount: {
    type: "number",
    required: true,
    min: 0,
    exclusiveMin: true,
  },
  category: { type: "string" },
  reference: { type: "string" },
  date: { type: "date" },
};
