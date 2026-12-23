export const createMaalInSchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  date: { type: "date", required: true },
  supplier_name: { type: "string", required: true, nonEmpty: true },
  source: { type: "string" },
  vehicle_number: { type: "string" },
  notes: { type: "string" },
  created_by: { type: "string" },
};

// Item rows are normalized and validated as a collection by the controller.
export const addMaalInItemsSchema = {};

export const listMaalInSchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  date: { type: "date" },
};

export const approveMaalInSchema = {
  action: { type: "enum", required: true, enum: ["approve", "reject"] },
  approved_by: { type: "string" },
};
