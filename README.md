<div align="center">

# LedgerFlow

### Enterprise-Grade Indian GST Billing, Multi-Inventory & ERP SaaS

[![React](https://img.shields.io/badge/React-18-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-007ACC?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-Express-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-316192?style=for-the-badge&logo=postgresql&logoColor=white)](https://supabase.com/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)

**Fast counter billing, shared multi-warehouse stock control, real-time cross-device sync, and one-click WhatsApp PDF sharing—built for Indian wholesalers, retailers, and multi-branch businesses.**

[Features](#-key-features) • [Architecture](#-system-architecture) • [Tech Stack](#-tech-stack) • [Getting Started](#-getting-started) • [Deployment](#-deployment) • [Security](#-security--data-isolation)

</div>

---

## Overview

**LedgerFlow** is a full-stack, multi-tenant Inventory Management and GST/Non-GST Billing ERP designed for real-world Indian business operations. Unlike single-shop billing tools, LedgerFlow supports a **many-to-many Multi-Business and Multi-Inventory architecture**, allowing a single business owner and their staff to manage multiple legal entities (each with separate GSTINs, invoice series, and ledgers) while drawing stock atomically from shared or dedicated warehouses.

---

## Key Features

### 1. Many-to-Many Multi-Business & Multi-Inventory Architecture
* **Multiple Businesses per Owner:** Create and switch between multiple businesses under one account, each with isolated GSTINs, branding, invoice numbering, and financial ledgers.
* **Shared & Dedicated Inventories:** Link one business to multiple warehouses/godowns, or allow multiple businesses owned by the same owner to sell from a shared inventory pool.
* **Atomic Stock Deduction:** Prevents race conditions and negative-stock corruption when multiple counters or businesses bill from the same warehouse simultaneously.
* **Stock Transfers & Movement Logs:** Track every stock-in, stock-out, and inter-warehouse transfer with `inventory_id`, `business_id`, and user audit trails.

### 2. Complete Indian Billing & Accounting Suite
* **GST & Non-GST Invoicing:** Automatic CGST, SGST, and IGST calculations with clean printable layouts.
* **Full Document Lifecycle:** Create and manage **Invoices**, **Quotations**, **Sales Orders**, **Credit Notes**, **Sales Returns**, **Purchases**, **Purchase Orders**, **Expenses**, and **Customer Payment Receipts**.
* **Clear Pricing:** Every product has a selling price (before GST) that can be adjusted on the bill; the purchase price is optional.
* **Party Ledgers:** Real-time receivables, payables, and balance tracking for customers and suppliers.

### 3. Zero-Refresh Real-Time Synchronization
* **Server-Sent Events (SSE) Bus:** Changes made by one employee (new product, invoice, customer, or stock update) broadcast immediately to other logged-in staff and owners in the same organization.
* **Instant Cross-Tab Sync:** Powered by React Query cache invalidation and `BroadcastChannel` so open browser tabs stay in sync with zero manual refreshes.
* **Universal Inline `+ Add New` Modals:** Add new products, customers, suppliers, categories, units, or warehouses directly from billing or purchase screens and use them immediately.

### 4. Zero-Cost WhatsApp Document & PDF Sharing
* **Tokenized Public Share Links (`/share/:token`):** Generates secure, read-only, 30-day expiring public PDF views that expose only customer-facing invoice details—never internal cost prices or margins.
* **Device-Aware Sharing:**
  * **Desktop:** Instant **WhatsApp Web** launch (skipping extra redirect clicks) or **WhatsApp Desktop App (`wa.me`)** toggle.
  * **Mobile:** Native `wa.me` deep links plus Web Share API support for direct PDF file attachment.
* **Auto Phone Normalization:** Automatically formats 10-digit Indian mobile numbers with the `91` country code and prompts inline if a customer's number is missing.

### 5. Role-Based Access Control (RBAC) & Super Admin Panel
* **Granular Employee Permissions:** Assign staff to specific businesses with controlled access to billing, inventory, purchases, or reports. Employees automatically inherit access only to inventories linked to their assigned business.
* **Super Admin Panel (`/admin`, with its own login at `/admin/login`):** All businesses with their owners, sales and profit, and new customers with their contact details, without exposing any bill, stock or customer of a business.

### 6. Analytics, Smart Decisions & Editorial UI
* **Interactive Dashboards:** Revenue, expense, stock health, and cash-flow charts powered by Recharts.
* **Clean Flat Enterprise UI:** High-contrast Light and Dark mode, distraction-free architectural tables, and full responsiveness across Mobile, Tablet, and Desktop.

---

## System Architecture

```text
                     [ Browser / Shop Counter ]
              (React + Vite + TypeScript + React Query)
                                 │
                   HTTPS (HTTP-Only Auth Cookies)
                                 ▼
              ┌─────────────────────────────────────┐
              │    Cloudflare DNS / Proxy & CDN     │
              └──────────────────┬──────────────────┘
                                 │
          ┌──────────────────────┴──────────────────────┐
          ▼                                             ▼
┌───────────────────────┐                     ┌───────────────────────┐
│   Frontend Hosting    │                     │   Backend API Server  │
│  (Cloudflare Pages /  │                     │  (Node.js + Express + │
│       Netlify)        │                     │   TypeScript + SSE)   │
└───────────────────────┘                     └───────────┬───────────┘
                                                          │
                                                Parameterized SQL
                                                          ▼
                                              ┌───────────────────────┐
                                              │  Supabase PostgreSQL  │
                                              │  (RLS Enabled on All  │
                                              │    Public Tables)     │
                                              └───────────────────────┘
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, TanStack React Query, Recharts, Lucide Icons |
| **Backend** | Node.js, Express.js, TypeScript, Server-Sent Events (SSE), Multer |
| **Database** | PostgreSQL (hosted on Supabase) with Row Level Security (RLS) |
| **Auth & Security** | HTTP-Only Cross-Site Cookies, JWT, RBAC Middleware, Tenant Isolation |
| **Deployment** | Cloudflare Pages / Netlify (Frontend), Render (Backend), Cloudflare DNS & Proxy |

---

## Getting Started

### Prerequisites
* **Node.js** `v18+` and **npm**
* A **PostgreSQL** database (local or Supabase)

### 1. Clone the Repository
```bash
git clone https://github.com/Prasad2123/LedgerFlow.git
cd LedgerFlow
```

### 2. Configure & Run the Backend
```bash
cd backend
npm install
```

Create a `backend/.env` file:
```env
PORT=5000
DATABASE_URL=postgresql://user:password@host:5432/postgres
JWT_SECRET=your_strong_jwt_secret_of_32_or_more_characters
OTP_PROVIDER=mock_onscreen
FRONTEND_URL=http://localhost:5173
NODE_ENV=development
```

Start the backend server:
```bash
npm run dev
```

To try things without touching the database in `.env`, start the test copy instead. It keeps its own data in `backend/.testshop`, also after a restart:
```bash
npm run dev:test
```

### 3. Configure & Run the Frontend
```bash
cd ../frontend
npm install
```

Create a `frontend/.env` file:
```env
VITE_API_BASE_URL=http://localhost:5000/api/v1
VITE_APP_NAME=LedgerFlow
```

Start the frontend development server:
```bash
npm run dev
```

### 4. Production Build Verification
```bash
# Backend build
cd backend && npm run build

# Frontend build
cd ../frontend && npm run build
```

---

## Security & Data Isolation

* **PostgreSQL Row Level Security (RLS):** Enabled across all `public` schema tables to block unauthorized direct PostgREST access while allowing authenticated backend queries.
* **Strict Multi-Tenant Scoping:** Every API endpoint validates `organizationId`, `businessId`, and RBAC permissions on the server—users can never query or link another organization's inventory or financial records.
* **Zero-Leak Public Sharing:** `/api/v1/public/share/:token` strips internal purchase costs, profit margins, and warehouse IDs before rendering customer documents.
* **Secure Cookie Auth:** Uses `HttpOnly`, `Secure`, and `SameSite` cookie policies with explicit CORS origin allowlisting.

---

## Deployment

| Service | Recommended Platform | Key Configuration |
| :--- | :--- | :--- |
| **Frontend** | Cloudflare Pages *(or Netlify)* | Root: `frontend` · Build: `npm run build` · Output: `dist` |
| **Backend** | Render | Root: `backend` · Set `FRONTEND_URL`, `DATABASE_URL`, `JWT_SECRET` (32+ random characters), `SUPER_ADMIN_PASSWORD` (and `SUPER_ADMIN_EMAIL` for another ID), `OTP_PROVIDER`, and CORS origins |
| **Database** | Supabase (Mumbai / Singapore) | PostgreSQL with RLS enabled on all `public` tables |

---

## License

This project is proprietary software developed for **LedgerFlow**. All rights reserved.
