# Worker + D1 prototype (not deployed)

This folder is an isolated design/prototype area. It is not connected to the live Netlify app or Firebase.

## Why this schema

- Keeps the existing Firestore document IDs and JSON payloads intact during import.
- Separates each business, collection, and document by a composite primary key.
- Records a monotonically increasing change cursor for low-frequency polling, avoiding Durable Objects in the first cost test.
- Supports idempotency keys for safe retries after network timeouts.
- Uses JSON validity checks at the database boundary.

## Collections that the migration inventory must cover

Administrative source collections:
- `clients`
- `services`
- `staff`
- `appointments`
- `cashMovements`
- `giftCards`
- `resources`
- `treatmentRecords`
- `appointmentSeries`

Professional projections:
- `publicInfo/profile` (document path, not a collection)
- `professionalClients`
- `professionalStaff`
- `professionalAppointments`

The private `businesses/{businessId}` document must be preserved for the administrative app but must never be returned to professional sessions. Its Mercado Pago access tokens and private payment configuration require secret-aware handling.

## Security requirements before an API is usable

1. Verify Firebase ID-token signatures against Google's published JWKS, including `kid`, RS256, `aud`, `iss`, `exp`, `iat`, and `sub`.
2. Authorize by server-side allowlist of exact UIDs and verified emails. Never accept a role, business ID, or allowed collection from the browser as authority.
3. Admin allowlist: owner UID `7s53P27wzQWuTYCbDxvCSlIM58n2` and secretary UID `mPGgPnM9mgf4T1TjWKVhII6bONZ2`. Professional identity is restricted to its own safe projections and treatment-record permissions; confirm its exact UID before enabling.
4. Apply collection-level read/write rules on every request. Deny by default.
5. Keep all payment secrets out of public projections and professional responses.
6. Add request-size limits, schema validation, rate limits, CORS allowlist, audit logging, and safe error responses.
7. Use prepared SQL statements. Use a transaction or D1 batch for document mutation plus change-log insert.
8. Poll changes with a cursor and bounded page size. Do not use full-collection scans for refresh.
9. Add automated tests for owner, secretary, professional, unknown account, invalid/expired token, cross-business access, private fields, duplicate idempotency key, and delete propagation.

## Cost gate

Do not create a paid Cloudflare account, enable billing, deploy a Worker, create a production D1 database, or import real data as part of this prototype. D1 and Workers have separate usage/billing dimensions; a Workers spending limit is not a guaranteed total cap for the whole architecture. First run a local or isolated test, then verify current account-level billing controls and estimate with measured usage. If a total spend ceiling cannot be guaranteed, do not migrate to this option.

## Rollback

Firebase remains the source of truth until a separately approved cutover. Keep it intact throughout the pilot and the observation period.
