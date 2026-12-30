# Unvague frontend

The public pages and client, freelancer and admin workspaces connect to the Unvague Express backend. Workspace records are persisted by the backend.

## Run locally

Clone the frontend alongside the backend so the folder names are:

```text
Unvague/
  backend/
  frontend/
```

From the backend folder:

```powershell
npm ci
npm start
```

Open [http://127.0.0.1:5000/](http://127.0.0.1:5000/) in your browser. The backend serves the UI and API on the same origin. If port 5000 is in use, set `PORT` to an available port before starting.

Local mode provides fixed demo client, freelancer and admin identities. Choose one on the login page. In cloud mode, sign in using an existing verified Supabase account and the role assigned on the server. Configure cloud and AI credentials in `backend/.env`.

Payments, document verification and file previews are simulations.

## Checks

From this folder after installing the backend dependencies:

```powershell
npm ci
npm run check
npm test
```

The browser integration test uses Google Chrome and an isolated in-memory SQLite database. It checks sign-in, brief analysis and editing, matching, requests, chat, simulated payment, milestones, delivery, rating and administrator verification across separate sessions.

## Production deployment

The live frontend is [unvague-frontend.vercel.app](https://unvague-frontend.vercel.app/). Run `npm run build` to copy the public assets into `public/`. The Vercel configuration serves that output and forwards `/api/` requests to the [production backend](https://unvague-backend.vercel.app/api/health). Sign in using an existing verified Supabase account.
