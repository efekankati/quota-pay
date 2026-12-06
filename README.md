# Quota Pay — Cross-Platform Receipt Splitting & Group Expense Platform

**Quota Pay** is a mobile (iOS & Android) and web (PWA) bill-splitting and group expense application tailored for Italy and the European Union. It combines **Google Gemini Vision OCR** for receipt parsing (including Italian *coperto* cover charges, quantities, and VAT), **real-time Supabase synchronization**, zero-install web guest claiming, European payment rails (Stripe, Apple Pay, Google Pay, Satispay, SEPA IBAN), and built-in GDPR/WCAG 2.1 AA compliance & accessibility pages.

> **Decoupled Infrastructure & Placement:** Multi-agent Terraform actuation and FIGARO placement optimization have been extracted into two standalone sibling repositories:
> - [`terraform-agentic-applier`](../terraform-agentic-applier) (`tf-agent`) — consumes `./tf-agent.manifest.yaml`
> - [`quota-figaro-orchestrator`](../quota-figaro-orchestrator) — standalone FIGARO placement & scaling optimizer

---

## Tech Stack

- **Frontend / Mobile:** Expo SDK 58 (`~58.0.24`), React `19.3.0`, React Native `0.88.1`, React Native Web `^0.21.2`, TypeScript `~6.0.3`, Zustand `^5.0.3`
- **Backend / AI Proxy (`server/`):** Node.js & TypeScript (`@supabase/supabase-js`, Google Gemini Vision REST proxy, Supabase AI token ledger & budget cap)
- **Data & Auth:** Supabase Auth + PostgreSQL + Realtime WebSockets
- **Payments:** `@stripe/stripe-js`, Apple Pay / Google Pay, Satispay (`satispay://`), SEPA IBAN validation
- **Compliance & A11y:** Dedicated `/privacy`, `/terms`, `/cookies`, `/refunds`, `/legal`, and `/contact` routes, GDPR cookie consent banner (`quota_cookie_consent_v1`), and WCAG 2.1 AA contrast/landmarks (see [COMPLIANCE_AUDIT.md](./COMPLIANCE_AUDIT.md))
- **Deployment:** Cloudflare Workers (`wrangler.jsonc`) + Heroku (`heroku.yml`) for 24/7 production, or Hybrid Proxmox Edge + AWS Spot (`tf-agent.manifest.yaml`, `docker/docker-compose.edge.yml`, `Caddyfile`)

---

## Repository Structure

```text
quota/
├── src/                         # Cross-platform app source (components, screens, services, store, i18n, config)
├── server/                      # Node.js/TypeScript Gemini AI proxy & Supabase token-ledger server
├── public/                      # Web PWA assets & index.html
├── android/ & ios/              # Bare native projects (source of truth for native builds)
├── e2e/                         # Multi-phone Android emulator E2E suite (five_phone_android_e2e.py)
├── scripts/                     # Unit/smoke scripts (testReceiptParser, testAuthPersistenceAndOta, syncTranslations)
├── docker/                      # Edge & cloud Dockerfiles + docker-compose.edge.yml + Caddyfile.ingress
├── tf-agent.manifest.yaml       # Declarative manifest for external terraform-agentic-applier (`tf-agent`)
├── Caddyfile                    # Caddy reverse proxy & automatic Let's Encrypt HTTPS
├── wrangler.jsonc               # Cloudflare Workers static SPA deployment config
├── heroku.yml                   # Heroku Docker build config (server/Dockerfile.ai-proxy)
├── COMPLIANCE_AUDIT.md          # Legal, privacy, storage, and WCAG 2.1 AA audit
└── .env.example                 # Environment template
```

---

## Local Development Quickstart

### 1. Configure Environment Variables

```bash
cp .env.example .env
```

Fill in `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` (and `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY`) in `.env`.

### 2. Start the Node.js AI Proxy (`server/`)

```bash
cd server
npm install
npm run dev
```

The AI proxy listens on `http://localhost:3000` (`PORT=3000`) and exposes `/api/health`, `/api/ai/status`, `/api/ai/parse-receipt`, and `/api/ai/translate`.

### 3. Start the Expo Client (Web or Android)

From the repository root:

```bash
npm install

# Web (Expo + React Native Web)
npm run web
# Web with auth bypass for local UI testing:
npm run web:test

# Native Android (bare workflow)
npm run android

# Typecheck & parser/auth checks
npm run typecheck
npm run test:ocr
npm run test:auth
```

---

## Deployment

### Option A: 24/7 Production Hosting (Cloudflare Workers + Heroku)

1. **Web SPA on Cloudflare Workers (`wrangler.jsonc`):**
   Build the web bundle into `./dist` (`npx expo export --platform web`) and deploy via Wrangler:
   ```bash
   npx wrangler deploy
   ```
2. **AI Proxy on Heroku (`heroku.yml`):**
   Uses Heroku's container stack (`server/Dockerfile.ai-proxy`) to build and run the Node.js Gemini proxy (`git push heroku main`).

### Option B: Hybrid Proxmox Edge + AWS Spot (`terraform-agentic-applier`)

Deployment is driven externally via `terraform-agentic-applier` (`tf-agent`) using `./tf-agent.manifest.yaml`, `docker/docker-compose.edge.yml`, and `Caddyfile`:

```bash
# Validate manifest and embedded HCL modules
tf-agent validate --manifest ./tf-agent.manifest.yaml --check-hcl

# Plan placement (or pass a --plan-file decision JSON from quota-figaro-orchestrator)
tf-agent plan --manifest ./tf-agent.manifest.yaml --prompt "Place ingress and frontend on Proxmox edge, burst AI proxy to AWS Spot if needed"

# Dry-run or live apply
tf-agent apply --manifest ./tf-agent.manifest.yaml --auto-approve --dry-run
tf-agent apply --manifest ./tf-agent.manifest.yaml --auto-approve --use-existing-edge

# Run CostGuard budget & TTL watchdog
tf-agent guard --manifest ./tf-agent.manifest.yaml --interval 60

# Tear down the isolated (quota-pay, dev) workspace
tf-agent destroy --manifest ./tf-agent.manifest.yaml
```

---

## Multi-Phone Android E2E Testing

The E2E harness (`e2e/five_phone_android_e2e.py`) boots an organizer + guest Android emulator fleet and verifies receipt scanning, real-time Supabase sync, item claiming, and payment flows.

```bash
# 4-visible topology (1 Organizer + 3 visible guest emulators) with Gemini Vision OCR receipt analysis
python e2e/five_phone_android_e2e.py --scenario 4-visible --analyze-receipt

# 4-visible topology with manual bill creation (no AI proxy required)
python e2e/five_phone_android_e2e.py --scenario 4-visible --manual

# 10-headless topology (1 Organizer + 9 headless ATD guest emulators)
python e2e/five_phone_android_e2e.py --scenario 10-headless --analyze-receipt

# Reuse already-running emulators (resets app state via `pm clear`)
python e2e/five_phone_android_e2e.py --scenario 4-visible --analyze-receipt --reuse-running --keep-alive
```
