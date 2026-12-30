# UNVAGUE backend

Node.js 22.20+ · Express · Supabase PostgreSQL or local SQLite · Gemini or OpenAI · rule-based fallback engine.

This is the verified backend package: **23 automated tests** covering brief analysis, multilingual extraction, freelancer matching, the full client/freelancer/admin workspace workflow, cloud compare-and-swap storage and role enforcement.

## Run

```powershell
npm install   # once
npm test      # 23 tests
npm run dev   # http://127.0.0.1:5000 (frontend and API)
```

## Configuration

Copy `.env.example` values into `backend/.env` (never commit it):

```dotenv
PORT=5000
FRONTEND_ORIGIN=http://localhost:5173
STORAGE=local            # or "supabase" for cloud mode

# Cloud mode only:
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SERVICE_ROLE_KEY=eyJ...   # server-only; required for workspace APIs

# AI (one provider, or neither for rules-only mode):
GEMINI_API_KEY=...
GEMINI_MODEL=...
# OPENAI_API_KEY=...
# OPENAI_MODEL=...
```

For a fresh Supabase project run `schema.sql`, then `workspace-migration.sql`, once in the SQL Editor.

## API

- [API.md](API.md) — complete workspace API reference (sessions, briefs, freelancers, requests, projects, payments, milestones, ratings, messages, hours, verifications, admin, notifications).
- `demo.http` — example requests.
- Local demo identities (loopback only, `STORAGE=local`): `Bearer local-demo` (client), `Bearer demo-freelancer`, `Bearer demo-admin`, `Bearer demo-client-2`, `Bearer demo-freelancer-2`.
- Cloud mode requires a verified Supabase access token; the role is read from trusted `app_metadata.workspace_role` (default `client`).

Clone both GitHub repositories into sibling folders named `backend` and `frontend`. This backend serves the static frontend from `../frontend` on the same loopback HTTP origin. Open [http://127.0.0.1:5000/](http://127.0.0.1:5000/) and choose a workspace. Set `FRONTEND_DIR` to a different frontend checkout if needed, or `PORT` to an available port.

Local mode persists data in `data/unvague.sqlite`. Cloud mode supports signing in with existing verified Supabase accounts, with roles obtained from trusted `app_metadata.workspace_role`. The authentication configuration endpoint exposes only the project URL and publishable key. Keep service-role and AI credentials in the backend `.env`.

To validate the frontend, install its development dependencies with `npm ci`, then run `npm run check` and `npm test` from the frontend folder. The cross-role browser test uses Chrome and an isolated in-memory backend. Backend checks also include `node http-probe.cjs` and `node probe.cjs`.

## Production deployment

The Vercel backend project is [unvague-backend](https://unvague-backend.vercel.app/api/health). Vercel runs the HTTP handler exported by `src/app.js`. Production requires the `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `FRONTEND_ORIGIN` environment variables. Use `https://unvague-frontend.vercel.app` for the current frontend origin.

Configure a newly rotated `GEMINI_API_KEY` and its `GEMINI_MODEL` in the backend project's production environment to enable hybrid AI analysis. The analyzer uses local rules until an AI provider is configured. The public backend uses Supabase and verified user sessions.
