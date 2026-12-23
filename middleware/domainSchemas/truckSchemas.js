const scope = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
};
const mutableTruckFields = {
  date: { type: "date", required: true },
  driver_name: { type: "string" }, vehicle_number: { type: "string" },
  trip_details: { type: "string" }, cost: { required: true },
  fuel_cost: { required: true }, miscellaneous: { required: true },
  amount_paid: { required: true }, return_amount: { required: true },
};

export const addTruckSchema = { ...scope, ...mutableTruckFields };
export const listTrucksQuerySchema = { ...scope };
export const updateTruckSchema = { ...mutableTruckFields };
export const truckIdParamsSchema = {
  id: { type: "string", required: true, nonEmpty: true },
};
