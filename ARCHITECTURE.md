# Vouch architecture

This diagram covers the Vouch personal loan marketplace, the Vouch Admin console and the shared backend.

```mermaid
flowchart TB
  subgraph Clients["Client apps (React + Vite)"]
    Borrower["Borrower workspace<br/>vouch-seven-phi.vercel.app"]
    Lender["Lender workspace<br/>vouch-seven-phi.vercel.app"]
    Admin["Admin console<br/>vouch-admin-alpha.vercel.app"]
  end

  subgraph Edge["Vercel edge and build"]
    Static["Static assets + SPA rewrites"]
    Proxy["Admin /api/* proxy<br/>(no-store cache)"]
    Cron["Vercel Cron<br/>reminders every 5 min<br/>retention daily 03:00"]
  end

  subgraph API["Vouch API (Express in Vercel serverless function)"]
    Entry["api/index.js<br/>ensureDb() + app"]
    Guard["Middleware<br/>refreshStates · maintenance<br/>rate limits · session cookie auth<br/>role checks"]
    Routes["Routes<br/>auth · account · vault · deals<br/>support · admin · notifications"]
    Services["Services<br/>acceptance + closing · alerts outbox<br/>vault crypto + scanning · currency ZMW"]
  end

  subgraph Data["PostgreSQL (managed)"]
    CoreTables["Accounts and institutions<br/>users · borrower_profiles · sessions<br/>user_consents · auth_tokens · user_totp"]
    MarketTables["Marketplace<br/>loan_requests · offers · events<br/>offer_negotiations · notifications"]
    DealTables["Closing and money records<br/>deal_closings · closing_signatures<br/>repayment_schedules · closing_audit_log"]
    VaultTables["Document vault<br/>documents (AES-256-GCM)<br/>document_access_log · access_tokens<br/>institution_documents · closing_documents"]
    OpsTables["Operations<br/>alert_outbox · disputes · admin_audit_log<br/>rate_limits · error_events · backup_runs<br/>data_deletion_requests"]
  end

  subgraph External["Optional external services"]
    Resend["Resend email API"]
    Sent["Sent SMS API"]
    Scan["ClamAV / VirusTotal"]
    GitHub["GitHub Actions<br/>CI · uptime · backup restore check"]
  end

  Borrower --> Static
  Lender --> Static
  Admin --> Static
  Admin --> Proxy
  Proxy --> Entry
  Static -->|"/api/*"| Entry
  Cron -->|"GET /api/cron/*<br/>CRON_SECRET"| Entry
  Entry --> Guard --> Routes --> Services
  Routes <--> CoreTables
  Routes <--> MarketTables
  Routes <--> DealTables
  Routes <--> VaultTables
  Routes <--> OpsTables
  Services <--> OpsTables
  Services -.-> Resend
  Services -.-> Sent
  VaultTables -.-> Scan
  GitHub -->|"/api/ops/backups"| Entry
  GitHub -->|"health check"| Static
```

## Request flow

1. A browser loads the React app from Vercel. The app calls `/api/*` on the same origin.
2. The admin console sends `/api/*` through a Vercel rewrite to the marketplace backend. Cookies stay on the admin origin.
3. Each API request runs state refresh, rate-limit checks, cookie session auth and role checks before a route runs.
4. Borrower and lender routes write to PostgreSQL inside transactions for acceptance, closing, negotiation and admin actions.
5. Alerts are written to `alert_outbox`, then sent through Resend or Sent when keys are configured. Without keys, production marks them `skipped` and development marks them `logged`.
6. Documents are encrypted with AES-256-GCM before storage. Downloads use short-lived tokens, access checks, watermarked previews and an access log.
7. Vercel Cron calls the reminder and retention endpoints with `CRON_SECRET`. GitHub Actions runs CI, uptime checks and daily backup restore checks.

## Data and trust rules

- Money is stored in minor units. ZMW is the only enabled currency by default.
- Accepting one offer closes the request atomically, declines the other live offers and starts the closing checklist.
- Closing requires borrower signature, lender signature, proof of funding and borrower schedule acknowledgement.
- Admin actions write to `admin_audit_log`. Admin 2FA uses the same TOTP flow as user accounts.
- Privacy deletion removes sessions, tokens, vault bytes, closing bytes, institution document bytes and personal profile data, then anonymises the account.
