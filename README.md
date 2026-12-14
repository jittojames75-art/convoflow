# ConvoFlow

A new multi-tenant work-management SaaS starter for Convosis Technologies. The app combines a React 19/TypeScript interface with a tenant-scoped Express API and PostgreSQL.

## Included in this first release

- Company workspace signup and password login
- Server-side, HTTP-only cookie sessions and CSRF protection
- Organization membership and organization-scoped database records
- Dashboard metrics, task creation/status updates, project creation, and team directory
- Organization name and persisted glass/clay theme settings, including preview, reset, and restore
- Organization profile/branding, locale and time zone, and saved task/project workflow defaults
- Invitation links with role controls, member activation, and member-set availability statuses
- Per-member view and edit permissions for workspace modules, enforced by the API
- Configurable, server-enforced session timeouts and a tenant-scoped organization audit log
- Responsive glass surfaces, tactile pastel cards, accessible navigation, and reduced-motion support

## Run locally

Requirements: Node.js 20+, npm, and Docker Desktop (or a PostgreSQL 15+ server).

1. Copy `.env.example` to `.env`. For any non-local deployment, replace `SESSION_SECRET` with a unique random value of at least 32 characters.
2. Start PostgreSQL: `docker compose up -d db`
3. Install packages: `npm install`
4. Start the API and frontend: `npm run dev`
5. Open `http://localhost:5174`, create a company workspace, and sign in later with your email and password.

The API listens on port 4000; Vite proxies `/api` requests to it. The schema is applied when the PostgreSQL data volume is initialized. To initialize a fresh database manually, run `psql "$DATABASE_URL" -f backend/db/schema.sql`.

For an existing database, apply forward-only organization settings migrations with `npm run migrate --workspace backend` after configuring `.env`. The migration is safe to rerun and does not drop existing organization or work data. New invitations are generated as seven-day links in the People page; share those links directly with teammates.

Vite listens on all interfaces but only accepts requests addressed to `localhost` or private IPv4 addresses assigned to this computer. Other devices on the same Wi-Fi/LAN can open `http://<computer-LAN-IP>:5174`. The API and database stay on loopback. If Windows Firewall blocks other devices, run this from an elevated PowerShell to allow only the frontend port on the Private profile and local subnet:

```powershell
New-NetFirewallRule -DisplayName "ConvoFlow LAN (5174)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 5174 -Profile Private -RemoteAddress LocalSubnet
```

This is for trusted-LAN development only: it is not internet hosting, and the development server does not provide HTTPS. For public internet access, deploy behind HTTPS and a production reverse proxy instead.

## Production notes

Serve the frontend over HTTPS, configure `DATABASE_URL` and a strong `SESSION_SECRET`, set `NODE_ENV=production`, and run the backend and frontend build scripts. Production cookies are marked `Secure`. Provision and back up PostgreSQL separately; do not use the example development credentials in production.

Tenant identity comes from the authenticated server session, never from a client-supplied organization ID. Organization-owned queries include that session's organization ID, and the schema uses composite foreign keys to prevent cross-organization task/project assignments.

## Deploy on Render

The root `render.yaml` Blueprint deploys the Node web service and connects it to the existing Render PostgreSQL resource named `convosis_db`. Render detects the default filename automatically. When syncing the Blueprint, adopt the existing database resource rather than creating a duplicate. The deploy command initializes the database schema and applies migrations; the web service serves both the API and built frontend from one origin.

The web service uses Render's free plan and can spin down when idle. The existing PostgreSQL plan and data are retained; if it uses Render's free plan, the database expires after 30 days. Upgrade it before storing data you need to keep. Local workspace data is not transferred.
