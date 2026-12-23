export const addFeriwalaSchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  vendor_id: { type: "uuid", required: true },
  scraps: { required: true },
  // Kept as presence-only: the legacy endpoint requires this value but does
  // not use it in SQL, and existing callers may supply a non-UUID account key.
  account_id: { required: true },
};

export const feriwalaScopeQuerySchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
};

export const feriwalaWithdrawalSchema = {
  ...feriwalaScopeQuerySchema,
  vendor_id: { type: "uuid", required: true },
  amount: { type: "number", required: true, min: 0, exclusiveMin: true },
  date: { type: "date" },
  mode: { type: "string" },
  note: { type: "string" },
};

export const feriwalaBalanceQuerySchema = {
  ...feriwalaScopeQuerySchema,
  vendor_id: { type: "uuid", required: true },
  date: { type: "date" },
};

export const feriwalaBalancesQuerySchema = {
  ...feriwalaScopeQuerySchema,
  date: { type: "date" },
};

export const feriwalaLedgerQuerySchema = {
  ...feriwalaScopeQuerySchema,
  vendor_id: { type: "uuid", required: true },
};
