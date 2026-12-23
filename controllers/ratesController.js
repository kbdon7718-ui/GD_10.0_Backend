import * as ratesModel from "../models/ratesModel.js";

export async function addMaterial(req, res, next) {
  try {
    const material = await ratesModel.addMaterial(req.body);
    res.json({ success: true, data: { material } });
  } catch (err) {
    next(err);
  }
}

export async function getGlobalRates(_req, res, next) {
  try {
    const materials = await ratesModel.getGlobalRates();
    res.json({ success: true, data: { materials } });
  } catch (err) {
    next(err);
  }
}

export async function updateGlobalRate(req, res, next) {
  try {
    const { updatedGlobal, affectedVendors } =
      await ratesModel.updateGlobalRate(req.body);
    res.json({ success: true, data: { updatedGlobal, affectedVendors } });
  } catch (err) {
    next(err);
  }
}

export async function addVendor(req, res, next) {
  try {
    const vendor = await ratesModel.addVendor(req.body);
    res.json({ success: true, data: { vendor } });
  } catch (err) {
    next(err);
  }
}

export async function setVendorRate(req, res, next) {
  try {
    const vendorRate = await ratesModel.setVendorRate(req.body);
    res.json({ success: true, data: { vendorRate } });
  } catch (err) {
    next(err);
  }
}
export async function updateVendorRate(req, res, next) {
  try {
    const vendorRate = await ratesModel.updateVendorRate(req.body);
    res.json({ success: true, data: { vendorRate } });
  } catch (err) {
    next(err);
  }
}

export async function getVendorsWithRates(_req, res, next) {
  try {
    const rows = await ratesModel.getVendorsWithRates();
    const vendorsById = {};

    for (const row of rows) {
      if (!vendorsById[row.vendor_id]) {
        vendorsById[row.vendor_id] = {
          vendor_id: row.vendor_id,
          vendor_name: row.vendor_name,
          type: row.vendor_type,
          rates: [],
        };
      }
      if (row.scrap_type_id) {
        vendorsById[row.vendor_id].rates.push({
          scrap_type_id: row.scrap_type_id,
          scrap_type: row.scrap_type,
          vendor_rate: row.vendor_rate,
          rate_offset: row.rate_offset,
        });
      }
    }

    res.json({
      success: true,
      data: { vendors: Object.values(vendorsById) },
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteMaterial(req, res, next) {
  try {
    await ratesModel.deleteMaterial(req.params.scrap_type_id);
    res.json({ success: true, data: { message: "Material deleted" } });
  } catch (err) {
    next(err);
  }
}

export async function deleteVendor(req, res, next) {
  try {
    await ratesModel.deleteVendor(req.params.vendor_id);
    res.json({ success: true, data: { message: "Vendor deleted" } });
  } catch (err) {
    next(err);
  }
}
