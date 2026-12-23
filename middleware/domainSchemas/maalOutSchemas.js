const saleFields = {
  firm_name: { type: "string" },
  bill_to: { type: "string" },
  ship_to: { type: "string" },
  date: { type: "date", required: true },
  weight: { required: true },
  bill_rate: { required: true },
  original_rate: { required: true },
  gst_percent: { required: true },
  freight: { required: true },
  vehicle_no: { type: "string" },
  freight_payment_status: { type: "string" },
};

export const createSaleSchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  ...saleFields,
};
export const updateSaleSchema = saleFields;
export const listMaalOutSchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  date: { type: "date" },
  month: { type: "string" },
};
export const createPaymentSchema = {
  firm_name: { type: "string", required: true, nonEmpty: true },
  amount: { required: true },
  date: { type: "date", required: true },
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
};
export const updatePaymentSchema = {
  firm_name: { type: "string", required: true, nonEmpty: true },
  amount: { required: true },
  date: { type: "date", required: true },
};
