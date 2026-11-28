# Backend storage: SQLite + disk → MongoDB

Date: 2026-11-28 · Status: approved

## Goal
Store all backend data (site content, leads, uploaded images) in MongoDB so the API
keeps no state on local disk. Render then needs no persistent Disk and redeploys lose nothing.

## Decisions
- Driver: official `mongodb` package. No Mongoose — `zod` already validates every write.
- Images live in MongoDB GridFS (bucket `uploads`), not on disk or a third-party CDN.
- No data migration: a new database is seeded from `seed/content.json`; existing
  SQLite data is not imported.
- Frontend and admin are unchanged: same routes, same JSON shapes, numeric lead ids,
  image URLs stay `/uploads/<name>`.

## Data model (one database)
| Collection | Document | Notes |
|---|---|---|
| `content` | `{ _id: <section key>, data, updatedAt }` | keys: site, services, process, work, seo, legal |
| `leads` | `{ _id: <number>, created_at, name, email, phone, company, service, budget, details, page }` | API returns `_id` as `id` |
| `counters` | `{ _id: "leads", seq }` | atomic `$inc` gives the next lead id |
| `uploads.files` / `uploads.chunks` | GridFS | `filename` unique; `contentType`; `length` = size; `uploadDate` = createdAt |

## Behaviour
- Startup: connect to `MONGODB_URI` (database `MONGODB_DB`, default `adsimplify`)
  before `app.listen`. Missing or unreachable URI → log a clear message and exit(1).
- Seeding: for each seed key, upsert with `$setOnInsert` — fills missing sections,
  never overwrites edits.
- `GET /uploads/:name`: validate name, stream from GridFS with the original
  `Content-Type` and `Cache-Control: public, max-age=31536000, immutable`; 404 if missing.
- Upload validation (types, 5 MB, magic-number check, filename sanitising) is unchanged.
- All db/upload functions become async; Express 5 forwards rejected promises to the
  existing error handler (500).

## Config
- Add `MONGODB_URI` (required), `MONGODB_DB` (optional).
- Remove `DATA_DIR`. Atlas Network Access must allow `0.0.0.0/0` for Render free plan.

## Verification
Run locally against MongoDB and exercise: `/health`, `GET /api/content`, admin login,
content save, image upload → fetch `/uploads/<name>` → list → delete, contact submit,
lead list → delete; restart the API and confirm data persists.
