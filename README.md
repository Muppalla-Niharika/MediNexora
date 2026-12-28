<div align="center">
  <img src="public/images/medinexora-logo.png" alt="MediNexora — Health Vault" width="280" />

  <h1>MediNexora</h1>
  <p><strong>Never lose a report, never miss a dose.</strong></p>
  <p>A privacy-first personal and family healthcare management platform built with Next.js App Router, TypeScript, and Supabase PostgreSQL with Row Level Security.</p>

  <p>
    <code>Next.js 15</code> ·
    <code>React 19</code> ·
    <code>TypeScript 5.8</code> ·
    <code>Tailwind CSS v4</code> ·
    <code>Supabase (PostgreSQL / RLS / Storage / Edge Functions)</code> ·
    <code>27 Locales (22 Indian + 5 English)</code>
  </p>
</div>

---

> **Development status:** All core application phases (Stage 1 security hardening, Phases 1–3 features, UI/UX refinements, and Phase C multilingual support) are implemented and verified locally. In **Phase 4**, the disposable Supabase project (`ap-south-1`), migrations `001–011`, `dispatch-notifications` Edge Function, `medinexora_hourly_cleanup` cron job, live RLS/security SQL checks, and Vercel preview deployment are live. Final server-only secret entry, Cloudflare Turnstile keys, Resend SMTP verification, real-device Web Push delivery, end-to-end authenticated testing, production promotion, and `medinexora.xyz` DNS cutover remain pending.

<p align="center">
  <img src="public/images/hero-consultation.jpg" alt="Doctor consulting an adult patient in a calm modern clinic" width="760" />
</p>

## Table of Contents

- [Overview & Target Users](#overview--target-users)
- [Core Features](#core-features)
- [Multilingual Support](#multilingual-support)
- [System Architecture](#system-architecture)
- [Security & Privacy Engineering](#security--privacy-engineering)
- [Technology Stack](#technology-stack)
- [Repository Structure](#repository-structure)
- [Local Setup](#local-setup)
- [Verification & Automated Testing](#verification--automated-testing)
- [Current Status & Limitations](#current-status--limitations)
- [Medical & Privacy Disclaimer](#medical--privacy-disclaimer)

---

## Overview & Target Users

People managing ongoing conditions or caring for family members often end up with prescriptions, lab reports, and scans scattered across hospitals, phones, and messaging apps. **MediNexora** brings personal and family medical records, medicine schedules, appointments, and emergency information into one calm, private workspace.

**Designed for:**
- Individuals organizing prescriptions, reports, allergies, and follow-up visits across multiple hospitals.
- Parents managing dependent medical profiles for minors (ages 0–17) without separate child logins.
- Adult caregivers supporting older family members with explicit, revocable consent.
- Older adults who need clear navigation, readable typography, accessible contrast, and native-language support.

**Intentionally out of scope:** MediNexora is a personal healthcare organizer — not a hospital management system, doctor portal, diagnosis tool, or hospital/pharmacy discovery app.

---

## Core Features

### Authentication, Sessions & Account Security
- Email/password signup, login, logout, email verification, and password reset.
- **Server-side 2-device session limit:** Up to two active devices per account (any combination of phones/computers). Logging in on a third device requires selecting an existing device to revoke immediately.
- TOTP two-factor authentication (MFA) with one-time recovery codes, low-code warnings, and resumable lost-device recovery.
- Origin verification, server-side input validation (`zod`), database-backed rate limiting (with distinct `429` rate-limit vs. `503` unconfigured service responses), and **Cloudflare Turnstile** bot protection (fails closed in production).

### Patient, Family & Caregiver Profiles
- Unique auto-generated Patient ID, full name, complete date of birth with exact day/month/year age calculation, gender, blood group, phone, and registered email.
- Multiple allergy entries (name, type, reaction, severity) and editable emergency contacts.
- Separate guardian-managed minor profiles (ages 0–17) sharing one adult account's storage pool without mixing medical records.
- Explicit caregiver access grants with consent tracking, revocation controls, and escalation preferences.

### Personal Medical Locker & Secure Sharing
- Clean two-level folder structure: **`Health Issue → Hospital / Visit → Medical Files`**.
- Upload PDF, JPG, JPEG, and PNG documents with server-side magic-byte validation and a **50 MB shared quota** per adult account.
- Preview, download via short-lived signed URLs, rename, notes, search, and a **30-day recycle bin** with restore and permanent purge.
- **Private document sharing:** Revocable share links with optional PIN protection, expiry, atomic view limits, and an access-history log (`share_access_events`). No public medical file URLs are exposed.

### Medicines, Adherence & Appointments
- Timezone-aware medicine scheduling (`date-fns-tz`) supporting multiple daily doses, weekdays, start/end dates, and safe evening/midnight/month-boundary handling.
- Authoritative patient dose responses (`Taken`, `Skipped`, real `Snooze`) protected against retry overwrites.
- Tablet quantity tracking, refill alerts, weekly adherence view, and optional caregiver escalation for missed doses.
- Appointment tracking with reminders and optional private experience notes.

### Doctor Visit Summary PDF & Emergency Tools
- **Doctor Visit Summary PDF (`pdf-lib`):** Downloadable summary generated from real account records with selectable patient info, appointments, reports, and doctor questions. Private experience notes stay excluded unless explicitly opted in.
- **Emergency Health Card & Revocable QR:** Displays approved critical details (blood group, allergies, emergency contacts) via unpredictable, revocable QR tokens with strict data minimization.
- **Emergency Assistance (`/emergency`):** Country-specific emergency numbers and instructions with service-worker offline caching.

### Notifications & Built-In Assistant
- Web Push notification pipeline (VAPID) with quiet hours, privacy-safe lock-screen copy (no sensitive medical details exposed), honest delivery statuses (`sent`, `unconfirmed`, `delivery_failed`), bounded retries, and optional lifestyle notifications **OFF by default**.
- **MediNexora Assistant:** Zero external AI APIs — patient data never leaves the application boundary. Strictly scoped to three roles:
  1. **Personal Data Assistant:** RLS-backed retrieval of the signed-in user's appointments, reminders, folders, reports, and active medicines.
  2. **Website Guide:** Step-by-step instructions and troubleshooting with direct links to MediNexora pages.
  3. **Safe Health Boundary:** Never diagnoses, prescribes, or recommends drug dosages; displays urgent emergency guidance with country-specific numbers for potentially life-threatening symptoms.

### Privacy, Data Export & Encrypted Backups
- Complete JSON/ZIP user data export (including caregiver grants, escalation events, emergency cards, and share access events) with duplicate-filename handling and profile separation.
- Safe account deletion revoking shares, emergency QR tokens, caregiver grants, pending escalations, and cleaning up storage objects with irreversible tombstone hashing.
- **Encrypted backup & restore scripts:** AES-256-GCM database and storage backups using `REPEATABLE READ` snapshots, `json_populate_recordset` restores, generated-column verification, and pre-commit rollback on any count/checksum mismatch.

---

## Multilingual Support

MediNexora supports **27 locales** through a maintainable, component-separated i18n architecture (`src/lib/i18n/`), persistent account + cookie preferences (`accounts.preferred_language` + `mnx_locale`), searchable native-script selector in Settings, and compact header/footer switchers.

- **22 Indian languages** (Sanskrit intentionally excluded): Assamese (`as`), Bengali (`bn`), Bhojpuri (`bho`), Bodo (`brx`), Dogri (`doi`), Gujarati (`gu`), Hindi (`hi`), Kannada (`kn`), Kashmiri (`ks` — RTL), Konkani (`kok`), Maithili (`mai`), Malayalam (`ml`), Manipuri / Meitei Mayek (`mni`), Marathi (`mr`), Nepali (`ne`), Odia (`or`), Punjabi (`pa`), Santali / Ol Chiki (`sat`), Sindhi (`sd` — RTL), Tamil (`ta`), Telugu (`te`), and Urdu (`ur` — RTL).
- **5 English regional variants:** `en-IN`, `en-US`, `en-GB`, `en-AU`, and `en-CA` with regional spelling/vocabulary and `Intl` date/time/number formatting.
- **Scripts & RTL:** OS Unicode font stacks per script (no external font CDN required, preserving strict CSP `font-src 'self' data:`), true `dir="rtl"` mirroring for Urdu, Kashmiri, and Sindhi, and LTR preservation for email/phone/URL/date inputs.
- **Translation coverage:** `234 / 234` canonical UI keys across all 27 locales (`100%` parity, zero empty or copy-pasted English placeholders). All 22 Indian language catalogs are AI-authored in native scripts and should be reviewed by native speakers before broad public release.

---

## System Architecture

```mermaid
flowchart LR
    U["User Browser / PWA\n(Mobile, Tablet, Desktop)"] --> MW["Next.js Middleware\nNonced CSP + Session Refresh"]
    MW --> APP["Next.js 15 App Router\nSSR Pages, API Routes & Server Actions"]
    APP --> AST["Rule-Based Assistant\n(No External AI APIs)"]
    AST --> DB
    APP --> AUTH["Supabase Auth\n(JWT + TOTP MFA)"]
    APP --> DB["Supabase PostgreSQL\nRLS + Tracked Migrations 001–011"]
    APP --> ST["Private Storage Bucket\n(Signed URLs + Magic-Byte Validation)"]
    CRON["pg_cron + pg_net\n+ Vault Secrets"] --> EF["Supabase Edge Function\n(dispatch-notifications)"]
    EF --> DB
    EF --> ST
    EF --> PUSH["Web Push (VAPID)"]
```

- **Strict server-mediated mutations:** Direct browser writes to `medical_files` and sensitive tables are blocked; uploads follow an `upload-init` → private storage → `upload-confirm` flow with database and server path validation.
- **Database evolution:** Tracked, forward-only SQL migrations (`supabase/migrations/20261224000001` through `20261228000001`). Migrations `001–007` are frozen and checksum-verified by `npm run test:checksums`. Migration `011` pins `search_path = public` on all trigger and helper functions.
- **Storage policy & quotas:** **Supabase Storage exclusively** (no Cloudflare R2 or external storage provider). Under the Supabase Free `1 GB` allowance: `10 MB` max PDF / `5 MB` max image, `50 MB` per-account shared pool (with 80% warning banner), `800 MB` global warning threshold, and `900 MB` global hard stop (`HTTP 507`) to prevent unexpected overages.
- **Health monitoring:** `/api/health` checks scheduled job freshness and storage deletion queue state, returning HTTP `200` only when healthy and `503` when degraded.

---

## Security & Privacy Engineering

| Layer | Implementation |
| --- | --- |
| **Database Isolation** | PostgreSQL Row Level Security (RLS) on every patient-owned table; cross-user and revoked-device isolation enforced server-side. |
| **Storage Safety** | Private bucket only; server-validated storage paths (`is_valid_storage_key`); magic-byte content checks; quota enforcement; orphan cleanup queue. |
| **CSP & Browser Hardening** | Dynamic per-request nonced Content Security Policy in `src/middleware.ts`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and production HSTS. |
| **Session & Device Control** | HMAC-signed device sessions (`device_sessions`), immediate revocation on disconnect, 30-day idle expiration. |
| **Abuse & Secret Hygiene** | Same-origin checks, Cloudflare Turnstile server-side verification, database-backed rate limiting, irreversible `TOMBSTONE_PEPPER` hashing for deleted accounts, no `service_role` keys exposed to clients. |
| **Zero External AI Leakage** | Built-in assistant runs 100% locally against the authenticated user's RLS session — no medical records are sent to third-party AI or translation APIs. |
| **Encrypted Backups** | AES-256-GCM encryption for DB dumps and Storage objects with SHA-256 manifests and dry-run/rollback restore checks. |

---

## Technology Stack

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript 5.8, Tailwind CSS v4, Lucide Icons, PWA Service Worker (`public/sw.js`)
- **Backend & Data:** Supabase PostgreSQL, Supabase Auth, Supabase Storage, Supabase Edge Functions (Deno), `pg_cron`, `pg_net`
- **Documents & Media:** `pdf-lib`, `pdfjs-dist`, `qrcode`, `jszip`
- **Validation, Time & Messaging:** `zod`, `date-fns`, `date-fns-tz`, `web-push`, Resend (Custom SMTP), Cloudflare Turnstile
- **Storage:** Supabase Storage exclusively (**Cloudflare R2 is permanently excluded**)
- **Testing & Local DB:** Node test runners (`scripts/test-*.mjs`), `embedded-postgres` (PostgreSQL 17 local harness), behavioural mutation testing, production browser CSP tests

---

## Repository Structure

```text
MediNexora/
├── public/
│   ├── icons/                      # PWA icons
│   ├── images/                     # Brand logo, emblem, and editorial hero photo
│   ├── manifest.json               # Web app manifest
│   └── sw.js                       # Offline caching & push service worker
├── scripts/
│   ├── backup-db.mjs               # Encrypted PostgreSQL backup (AES-256-GCM)
│   ├── backup-files.mjs            # Encrypted Storage backup with manifest
│   ├── restore-backup.mjs          # Validated rollback-safe restore script
│   ├── pg-local-harness.mjs        # Ephemeral embedded-postgres harness
│   └── test-*.mjs                  # Security, RLS, migration, i18n, assistant & browser suites
├── src/
│   ├── app/
│   │   ├── (app)/                  # Authenticated routes (dashboard, folders, medicines, appointments, summary, emergency-card, etc.)
│   │   ├── (auth)/                 # Auth routes (login, signup, onboarding, forgot/reset-password, device-limit)
│   │   ├── api/                    # Server API routes (auth, files, shares, summary/pdf, emergency-card, push, assistant, account, health, preferences)
│   │   ├── card/[token]/           # Revocable emergency health card view
│   │   ├── emergency/              # Offline-capable emergency directory
│   │   ├── legal/                  # Privacy notice & terms
│   │   └── share/[token]/          # Private revocable document-share view
│   ├── components/
│   │   ├── features/               # Feature client modules (incl. modular folder-detail/)
│   │   ├── i18n/                   # I18nProvider & searchable LanguageSelector
│   │   ├── layout/                 # Responsive AppShell with RTL support
│   │   └── ui/                     # Shared accessible UI primitives
│   ├── lib/
│   │   ├── actions/                # Server Actions
│   │   ├── assistant/              # Rule-based multilingual assistant & safety rules
│   │   ├── domain/                 # Scheduling, adherence, quotas, age, validation
│   │   ├── i18n/                   # 27 locale definitions & message catalogs
│   │   ├── pdf/                    # Doctor Visit Summary PDF builder
│   │   ├── security/               # Audit, crypto, device sessions, origin, path, rate-limit, recovery, Turnstile
│   │   ├── storage/                # Storage adapter abstraction
│   │   └── supabase/               # Browser, server, and admin Supabase clients
│   └── middleware.ts               # Dynamic per-request nonce CSP & session guard
├── supabase/
│   ├── functions/                  # dispatch-notifications Edge Function & shared retry logic
│   └── migrations/                 # Forward-only SQL migrations 001–010
├── .env.example                    # Safe environment variable template
└── SETUP.md                        # External deployment guide (Supabase, Resend, Turnstile, VAPID, Vercel)
```

---

## Local Setup

### Prerequisites
- **Node.js** 22+ and **npm**
- *(Optional for live auth/storage testing)* A free-tier Supabase project (`ap-south-1`), Resend SMTP key, Cloudflare Turnstile keys, and Web Push VAPID keys — see [SETUP.md](SETUP.md).

### 1. Install dependencies
```bash
npm install
```

### 2. Configure local environment variables
```bash
cp .env.example .env.local
```
Fill in `.env.local` using your own development keys. **Never commit `.env.local` or real secrets.**

### 3. Start the development server
```bash
npm run dev
```
Open `http://localhost:3000`. Note: Without live Supabase credentials configured in `.env.local`, auth routes intentionally return `503` (service unavailable) instead of faking success or returning a misleading `429`.

---

## Verification & Automated Testing

```bash
# Static quality & production build
npm run typecheck
npm run lint
npm run build

# Core security, scheduling, assistant, i18n, and route suites
npm run test:checksums      # Frozen migration integrity (001–007)
npm run test:security       # Security utility & policy checks
npm run test:stage1         # Stage 1 scheduling, upload & security checks
npm run test:corrections    # Regression checks for reminder/CSP/timezone fixes
npm run test:assistant      # Personal assistant safety, RLS & prompt-injection checks
npm run test:i18n           # 27 locales, key parity, RTL, Sanskrit exclusion, assistant scripts
npm run test:auth-routes    # Auth & lost-device recovery route checks
npm run test:routes-extra   # Extra API route validation checks

# Embedded PostgreSQL 17 integration & browser suites
npm run test:migrations     # Forward-only migration install & idempotency
npm run test:reminders      # Reminder dispatch, retries & error handling
npm run test:backup-rt      # Encrypted backup & rollback-safe restore round-trip
npm run test:browser        # Production build CSP & interactive browser checks
npm run test:mutation       # Behavioural mutation test suite
```

All local automated tests use synthetic fixtures only — no real patient data is included anywhere in this repository.

---

## Current Status & Limitations

| Area | Status | Notes |
| --- | --- | --- |
| Stage 1 Security & Reliability | Implemented & locally verified | Migrations `001–007` frozen with checksum verification; 41/41 behavioural mutations caught at baseline. |
| Phase 1 (Caregivers, Adherence, Refills) | Implemented & locally verified | Caregiver consent/revocation, real snooze, weekly adherence, refill alerts, appointment notes. |
| Phase 2 (Summary PDF, Emergency QR, Alerts, Share History) | Implemented & locally verified | `pdf-lib` PDF generation, revocable QR cards, offline `/emergency`, share access history. |
| Phase 3 (Export, Deletion, Backups, Modular UI) | Implemented & locally verified | Export/deletion/backup updated for migrations `008–009`; modular folder detail components. |
| Phases A–B (Landing & App-Wide UI/UX) | Implemented & visually verified | Editorial navy/ivory/teal design system across public and authenticated screens. |
| Phase C (Multilingual Support — 27 Locales) | Implemented & locally verified | `234/234` canonical UI keys, RTL (`ur`/`ks`/`sd`), script-aware assistant. **Native-speaker review recommended** before public release; secondary legal/helper prose falls back to English. |
| Phase 4 (Live Cloud Setup & Real-Device Testing) | In Progress | Disposable Supabase (`ap-south-1`), migrations `001–011`, Edge Function, hourly cleanup cron, live RLS/security SQL checks, and Vercel preview are live. Server-only secrets, Cloudflare Turnstile keys, Resend SMTP, real-device Web Push, E2E live auth testing, production promotion, and `medinexora.xyz` DNS setup remain pending. |

---

## Medical & Privacy Disclaimer

MediNexora is a personal record-keeping and reminder tool. It does not provide medical advice, diagnoses, or prescriptions. Always consult a qualified healthcare professional for medical decisions, and contact local emergency services immediately in a life-threatening situation.

*(Developed by Muppalla Niharika — MediNexora.)*
