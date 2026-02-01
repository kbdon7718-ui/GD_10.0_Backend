Scrap Pickup Requests (Vendor Portal)
===================================

This module is intentionally isolated from the existing godown/hisab logic.

Files added:
- db/pickup.sql   -- SQL to create `vendor_current_location` and `pickup_orders` tables
- routes/pickup.js -- Backend endpoints for receiving requests, updating vendor location, fetching nearby pickups, accepting pickups

Environment variables required:
- CUSTOMER_BACKEND_NOTIFY_URL (optional) — URL to POST { request_id, vendor_id } when pickup accepted

Notes:
- Do NOT store customer PII in vendor DB. The customer backend is responsible for contact lookup after acceptance.
- Distance is calculated at query time using Haversine formula in SQL; no spatial extensions are required.
