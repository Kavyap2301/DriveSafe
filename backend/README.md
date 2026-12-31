# DriveSafe Pro — Backend API

Complete Node.js + Express + MongoDB backend for **DriveSafe Pro – Employee Speed Violation Analyzer**, connected directly to the existing React frontend (`../frontend`) without modifying the frontend UI.

## Stack
- **Node.js + Express 5**
- **MongoDB + Mongoose**
- **ExcelJS** (`.xlsx` parsing & styled Highlighted/Master Excel generation, with `xlsx`/SheetJS fallback for legacy binary `.xls` uploads)
- **Multer** (in-memory `.xlsx`/`.xls` upload validation)
- **PDFKit** (Policy Analysis PDF reports)
- **JWT + bcryptjs** (Admin, Security, HR, Safety role-based authentication via `Authorization: Bearer` or `httpOnly` cookie)
- **Helmet, CORS, express-rate-limit, express-validator, dotenv**

## Quick Start

1. **Install dependencies**
   ```bash
   cd backend
   npm install
   ```

2. **Configure environment**
   Copy `.env.example` to `.env` (already generated for local development) and verify:
   - `MONGODB_URI=mongodb://127.0.0.1:27017/drivesafe_pro`
   - `JWT_SECRET=<strong-random-string>`
   - `CORS_ORIGIN=http://localhost:8443,http://127.0.0.1:8443,http://localhost:5173,http://127.0.0.1:5173`
   - Optional AI keys: `GEMINI_API_KEY` or `OPENAI_API_KEY` (falls back automatically to deterministic rule-based queries over actual data when unset)

3. **Start MongoDB** (ensure MongoDB is running on `127.0.0.1:27017`).

4. **Start the backend server**
   ```bash
   npm run dev   # or npm start
   ```
   API runs at `http://localhost:5000/api` (health check: `GET /api/health`).

5. **Frontend connection**
   `../frontend/.env` is configured with:
   ```env
   VITE_DRIVESAFE_API_BASE=http://localhost:5000/api
   ```
   Restart the Vite dev server in `../frontend` if it was already running so it picks up `.env`.

6. **Optional: Seed initial RBAC users**
   Set `SEED_ADMIN_PASSWORD`, `SEED_HR_PASSWORD`, `SEED_SAFETY_PASSWORD`, `SEED_SECURITY_PASSWORD` in `.env`, then run:
   ```bash
   npm run seed:users
   ```

## Master Excel Modes

- **YES (`maintainMaster=true`) — Maintain Historical Records**
  - Saves normalized violation records, monthly summaries, employees (matched by Employee ID), and upload history in MongoDB.
  - Prevents duplicate file uploads (`409 Conflict`) and duplicate violation counting.
  - Recalculates monthly consecutive streaks and calendar-quarter totals across all saved periods.
  - Queues recommended actions for authorized HR approval.
  - Enables Master Excel download (`GET /api/analysis/:reportId/downloads/master-excel` or `GET /api/master/download`).

- **NO (`maintainMaster=false`) — Current Excel Only**
  - Fully analyses the uploaded file and returns the same report structure, AI queries, Highlighted Excel, and Policy PDF.
  - Does **not** save historical monthly records, employees, or upload history.
  - Does **not** update Master Excel or invent missing historical months.
  - Stores an ephemeral snapshot (`expiresAt` TTL index) strictly to serve immediate downloads and AI queries for that report.

## Company Policy Engine

| Condition | Status | Excel Color | Recommended Action (Requires HR Approval) |
| --- | --- | --- | --- |
| 1st consecutive month with 3+ violations | `counselling` | Yellow | Counselling |
| 2nd consecutive month with 3+ violations | `warning` | Orange | Warning + ₹200 penalty |
| 3rd+ consecutive month with 3+ violations | `third` | Red | ₹500 penalty + accommodation review |
| More than 7 violations in a calendar quarter (`Jan–Mar`, `Apr–Jun`, `Jul–Sep`, `Oct–Dec`) | `quarterly` | Purple | Warning + accommodation review |
| Missing Employee ID / incomplete info | `missing` | Grey | Verify missing details before HR review |
| No policy trigger | `clear` | Green | No action required |

- A recorded month with fewer than 3 violations breaks the consecutive monthly sequence.
- Monthly and quarterly rules operate independently; overlapping triggers are all reported.
- Missing historical months are **never** treated as zero or fabricated.
- Every action is a recommendation requiring authorized HR approval.

## Key REST Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Service, MongoDB & AI mode status |
| `GET` | `/api/policy/rules` | Policy thresholds, quarters & color definitions |
| `POST` | `/api/auth/register` | Register account (first user becomes Admin; admins assign roles) |
| `POST` | `/api/auth/login` | Sign in (returns JWT + sets `httpOnly` cookie) |
| `POST` | `/api/auth/logout` | Sign out & clear cookie |
| `GET` | `/api/auth/me` | Current user profile (auth required) |
| `GET/PATCH` | `/api/auth/users` | Admin user management |
| `POST` | `/api/analysis/preview-columns` | Inspect workbook headers & auto-mapping |
| `POST` | `/api/analysis` | Upload & analyze `.xlsx`/`.xls` (`file`, `month`, `year`, `maintainMaster`, optional `columnMapping`, `allowReplace`) |
| `GET` | `/api/analysis` | List saved reports |
| `GET` | `/api/analysis/:reportId` | Get full report JSON |
| `POST` | `/api/analysis/:reportId/assistant` | Ask DriveSafe AI (Gemini / OpenAI / rule-based fallback) |
| `GET` | `/api/analysis/:reportId/downloads/:kind` | Download `highlighted-excel`, `policy-pdf`, or `master-excel` |
| `GET` | `/api/employees` | Search/filter/sort Master Excel employees |
| `GET` | `/api/employees/:employeeId/history` | Full employee monthly & transaction history |
| `PATCH` | `/api/employees/:employeeId` | Correct employee details (Admin/HR/Safety) |
| `PATCH` | `/api/employees/records/:recordId/assign-id` | Fix missing Employee ID & recalculate history |
| `GET` | `/api/policy/findings` | Filterable policy findings |
| `GET` | `/api/departments` | Department-wise analysis, repeat offenders & highest speed |
| `GET` | `/api/master` | Master Excel metadata & upload summary |
| `GET` | `/api/master/download` | Download updated Master Excel |
| `GET` | `/api/uploads` | Upload history |
| `DELETE` | `/api/uploads/:uploadId` | Delete upload & recalculate history (Admin only) |
| `GET/PATCH` | `/api/hr-approvals` | HR action approval queue & review (HR/Admin) |
| `GET` | `/api/audit-logs` | Audit trail (Admin/HR) |

## Authentication Mode
By default `ALLOW_PUBLIC_FRONTEND_ANALYSIS=true` so the existing DriveSafe Pro frontend (which has no login UI) works immediately. Sensitive endpoints (`/api/hr-approvals`, `/api/audit-logs`, `/api/auth/users`, employee corrections, upload deletion) **always** require a valid JWT and role authorization. Set `ALLOW_PUBLIC_FRONTEND_ANALYSIS=false` in production deployments to require JWT auth on all API routes.

## Testing
```bash
npm test              # Runs policy, parser, and full API integration tests
npm run test:policy   # Unit tests for all Company Policy Engine rules
npm run test:parser   # ExcelJS/.xls format, mapping, validation & duplicate tests
npm run test:api      # End-to-end API tests (YES/NO modes, auth, downloads, AI, HR, audit)
```
