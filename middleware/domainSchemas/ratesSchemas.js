const requiredUuid = { type: "uuid", required: true };
const requiredRate = { type: "number", required: true };

export const addMaterialSchema = {
  material_type: { type: "string", required: true, nonEmpty: true },
  base_rate: requiredRate,
};

export const updateGlobalRateSchema = {
  scrap_type_id: requiredUuid,
  new_global_rate: requiredRate,
};

export const addRateVendorSchema = {
  name: { type: "string", required: true, nonEmpty: true },
  vendor_type: { type: "string", required: true, nonEmpty: true },
};

export const setVendorRateSchema = {
  vendor_id: requiredUuid,
  scrap_type_id: requiredUuid,
  vendor_rate: requiredRate,
};

export const updateVendorRateSchema = {
  vendor_id: requiredUuid,
  scrap_type_id: requiredUuid,
  new_vendor_rate: requiredRate,
};

export const scrapTypeIdParamSchema = {
  scrap_type_id: requiredUuid,
};

export const vendorIdParamSchema = {
  vendor_id: requiredUuid,
};
