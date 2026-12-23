import * as truckModel from "../models/truckModel.js";

export async function addTruck(req, res, next) {
  try {
    const id = await truckModel.addTruck(req.body);
    res.status(201).json({ success: true, data: { id } });
  } catch (err) { next(err); }
}

export async function listTrucks(req, res, next) {
  try {
    const trucks = await truckModel.listTrucks(req.query);
    res.json({ success: true, data: { trucks } });
  } catch (err) { next(err); }
}

export async function updateTruck(req, res, next) {
  try {
    const updated = await truckModel.updateTruck(req.params.id, req.body);
    res.json({ success: true, data: { updated } });
  } catch (err) { next(err); }
}

export async function deleteTruck(req, res, next) {
  try {
    await truckModel.deleteTruck(req.params.id);
    res.json({ success: true, data: { message: "Truck record deleted successfully" } });
  } catch (err) { next(err); }
}
