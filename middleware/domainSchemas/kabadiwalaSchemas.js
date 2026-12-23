export const addKabadiwalaSchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  vendor_id: { type: "uuid", required: true },
  scraps: { required: true },
  payment_amount: { type: "number", min: 0 },
  payment_mode: { type: "string" },
  note: { type: "string" },
  date: { type: "date" },
};

export const kabadiwalaPaymentSchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  vendor_id: { type: "uuid", required: true },
  amount: { type: "number", required: true, min: 0, exclusiveMin: true },
  mode: { type: "string" },
  note: { type: "string" },
  date: { type: "date" },
};

export const kabadiwalaScopeQuerySchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
};

export const kabadiwalaBalancesQuerySchema = {
  ...kabadiwalaScopeQuerySchema,
  date: { type: "date" },
};

export const kabadiwalaLedgerQuerySchema = {
  ...kabadiwalaScopeQuerySchema,
  vendor_id: { type: "uuid", required: true },
};
