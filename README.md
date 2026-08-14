# Timeline Dashboard

A React + TypeScript timeline dashboard with token-based auth, talking
directly to the MES backend (as specified in the assignment — no
intermediary server).

```
timeline-dashboard/
├── frontend/    React 18 + TypeScript + Vite + MUI v6
└── NOTES.md     Required write-up: session/token, chart performance, time handling, assumptions/cuts
```

## Prerequisites

- Node.js 18+
- npm

## Run it

```bash
cd frontend
npm install
cp .env.example .env
# .env already points at the given MES host — edit only if that changes
npm run dev
```

Runs on `http://localhost:5173`. Log in with:

- **username:** `analytics_user`
- **password:** `dashboard123`

Data exists for **22–25 June 2026** — the date picker defaults to 23 June
2026; querying outside that range returns empty shifts.

## Building for production

```bash
cd frontend
npm run build   # outputs to frontend/dist
```

This was verified to typecheck (`tsc -b`) and build cleanly against the
dependency versions pinned in `frontend/package.json` (React 18, MUI v6).

## Notes

See [`NOTES.md`](./NOTES.md) for token storage rationale, the chart's
performance approach at 10k–20k points, UTC↔IST handling, and a list of
assumptions and cut corners.
