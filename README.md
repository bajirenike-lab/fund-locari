# fund.locari.africa — Locari ₦20,000,000 Crowdfunding Campaign

Story-driven, mobile-first crowdfunding website for **Locari** (`locari.africa`) built to raise **₦20,000,000** across Nigeria (starting in **Lagos & Ibadan**) with **Paystack** checkout (₦100 – ₦100M) and Major Backer / Impact Partner pledges.

## Quick Start (Local Preview)

```powershell
cd "c:\Users\Tope\Downloads\Locari Whatsapp chatbot\fund-locari"
npm start
```

Open **http://localhost:4000** in your browser.

> **Sandbox Preview Mode:** Until real Paystack API keys are added to `.env`, the site runs safely in preview mode so you can test the entire checkout, verification, live progress bar, supporter wall, and digital receipt flow without charging a real card.

## Run Automated Tests

```powershell
npm test
```

## Going Live on `fund.locari.africa`

### 1. Configure Environment Variables (`.env`)
Copy `.env.example` to `.env` and fill in your live details:
```env
PORT=4000
PUBLIC_URL=https://fund.locari.africa
CAMPAIGN_TARGET_NAIRA=20000000

PAYSTACK_PUBLIC_KEY=pk_live_...
PAYSTACK_SECRET_KEY=sk_live_...

DIRECT_BANK_NAME=Your Bank Name
DIRECT_BANK_ACCOUNT_NAME=Locari Digital Services
DIRECT_BANK_ACCOUNT_NUMBER=0123456789
FOUNDER_EMAIL=support@locari.africa
FOUNDER_WHATSAPP=234XXXXXXXXXX
```

### 2. Configure Paystack Webhook
In your **Paystack Dashboard → Settings → API Keys & Webhooks**:
- **Live Webhook URL:** `https://fund.locari.africa/webhook/paystack`
- **Live Callback URL:** `https://fund.locari.africa/?donation=callback`

All inbound webhooks are verified using HMAC SHA-512 (`x-paystack-signature` with `crypto.timingSafeEqual`) and processed idempotently so duplicate webhooks never double-count donations.

### 3. Deploy & Point DNS
Deploy this zero-dependency Node.js app to **Render**, **Railway**, **Fly.io**, or a VPS:
- **Build Command:** *(none required — zero external dependencies)*
- **Start Command:** `npm start`
- **Health Check Path:** `/health`
- In your `locari.africa` DNS panel, add a **CNAME** record pointing `fund` → your hosting provider domain and enable HTTPS.

## Campaign ₦20,000,000 Allocation
| Area | Share | Amount |
| :--- | ---: | ---: |
| Property Development | 25% | ₦5,000,000 |
| Agent Onboarding & Operations | 22% | ₦4,400,000 |
| Marketing & User Growth | 20% | ₦4,000,000 |
| WhatsApp Chatbot Scaling | 18% | ₦3,600,000 |
| Property Management | 15% | ₦3,000,000 |
| **Total** | **100%** | **₦20,000,000** |
