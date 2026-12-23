import { pool } from "../config/db.js";
import { NotFoundError } from "../middleware/errorHandler.js";

async function withTransaction(work) {
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const result = await work(client);
    await client.query("COMMIT");
    transactionOpen = false;
    return result;
  } catch (err) {
    if (transactionOpen) await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function addTruck(input) {
  const { company_id, godown_id, date, driver_name, vehicle_number, trip_details,
    cost, fuel_cost, miscellaneous, amount_paid, return_amount } = input;
  return withTransaction(async (client) => {
    const result = await client.query(
      `INSERT INTO truck_transactions
       (id, company_id, godown_id, date, driver_name, vehicle_number, trip_details,
        cost, fuel_cost, miscellaneous, amount_paid, return_amount, created_at)
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
       RETURNING id;`,
      [company_id, godown_id, date, driver_name, vehicle_number, trip_details,
        cost, fuel_cost, miscellaneous, amount_paid, return_amount]
    );
    return result.rows[0].id;
  });
}

export async function listTrucks({ company_id, godown_id }) {
  const result = await pool.query(
    `SELECT * FROM truck_transactions
     WHERE company_id = $1 AND godown_id = $2
     ORDER BY date DESC, created_at DESC;`,
    [company_id, godown_id]
  );
  return result.rows;
}

export async function updateTruck(id, input) {
  const { date, driver_name, vehicle_number, trip_details, cost, fuel_cost,
    miscellaneous, amount_paid, return_amount } = input;
  const result = await pool.query(
    `UPDATE truck_transactions
     SET date = $1, driver_name = $2, vehicle_number = $3, trip_details = $4,
         cost = $5, fuel_cost = $6, miscellaneous = $7,
         amount_paid = $8, return_amount = $9
     WHERE id = $10
     RETURNING *;`,
    [date, driver_name, vehicle_number, trip_details, cost, fuel_cost,
      miscellaneous, amount_paid, return_amount, id]
  );
  if (result.rowCount === 0) throw new NotFoundError("Record not found");
  return result.rows[0];
}

export async function deleteTruck(id) {
  const result = await pool.query(
    `DELETE FROM truck_transactions WHERE id = $1;`,
    [id]
  );
  if (result.rowCount === 0) throw new NotFoundError("Record not found");
}
