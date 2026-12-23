# 09 — Local Setup & Supabase Configuration Guide

## 1. Prerequisites
- Node.js 20+ and npm 10+
- A Supabase project (or PostgreSQL 13+ database + Supabase Auth project)

## 2. Environment Setup
1. Copy `.env.example` to `.env` in the repository root.
2. Fill in:
   - `DATABASE_URL`: PostgreSQL connection string (from Supabase Project Settings -> Database).
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`: from Supabase Project Settings -> API.
   - `JWT_SECRET`: a random 32+ character secret. The API refuses to start in production with a default or short `JWT_SECRET`.
   - `OTP_PROVIDER`: `mock_onscreen` shows the login OTP on screen. Demo use only; add an SMS provider before real customers use it.
   - `AUTH_EMAIL_VERIFICATION_REQUIRED`: `false` for local development (requires **Supabase Dashboard → Authentication → Sign In / Providers → Email → Confirm email → OFF**); `true` (enforced) in `NODE_ENV=production`.
3. Never commit `.env` or expose `SUPABASE_SERVICE_ROLE_KEY` in `frontend/`.

## 3. Install & Migrate
```bash
npm install --prefix backend
npm install --prefix frontend
npm run migrate
```

## 4. Run Locally
- Terminal 1 (Backend on port 5000):
  ```bash
  npm run dev:backend
  ```
- Terminal 2 (Frontend on port 5173):
  ```bash
  npm run dev:frontend
  ```

## 5. Switching to Standalone PostgreSQL Later
Update `DATABASE_URL` to your managed or self-hosted PostgreSQL instance, run `npm run migrate`, and optionally swap `AuthProvider` / `FileStorageProvider` implementations in `backend/src/server.ts`.
