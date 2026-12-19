# Blanket Run — Winter Hacks Submission Writeup

> Replace bracketed placeholders `[...]` after deploying to AWS, running the concurrency test, and uploading your demo video.

## Links
- **GitHub Repository (public):** https://github.com/Ashisranjanpradhan/blanket-run
- **Live App URL (Amplify Hosting):** `[https://main.<app-id>.amplifyapp.com]`
- **Demo Video (< 3 min, YouTube public/unlisted):** `[https://youtu.be/...]`
- **Team:** `Hack_a_thon` (Winter Hacks — Bharat Builds Tour, Event 03)

---

## 1. The Problem
During winter donation drives, blankets, jackets, sleeping bags, and thermal wear pile up at community collection points with no shared picture of available stock. Shelters post urgent needs over phone calls and chat threads. Volunteers end up double-booking the same pickup, driving to empty bins, or arriving at a shelter whose need was already met by someone else.

**Blanket Run** gives collection points, shelters, and volunteers one live, race-safe coordination layer.

---

## 2. What We Built
- **Live stock & needs board:** Browse collection points, available bundle counts, and shelter needs sorted by urgency (`CRITICAL` → `LOW`), with category and size filtering.
- **Race-safe bundle claiming:** Conditional DynamoDB writes inside `TransactWriteItems` guarantee a bundle can never be double-claimed and `availableCount` never goes negative.
- **Idempotent mutations:** Every mutating API call carries an `Idempotency-Key` header cached in DynamoDB with a 24-hour TTL so network retries never double-execute.
- **Leases & automatic reclamation:** Claims carry a 45-minute lease (configurable per point, or `LEASE_MINUTES=1` for demo). Volunteers can extend or release leases; an EventBridge schedule runs every 5 minutes to return expired claims to the pool.
- **Versioned shelter needs & route warnings:** Creating a route snapshots each need's `version`. On delivery, the API compares versions — if a need dropped, the volunteer gets a `"Deliver anyway, or reroute these items?"` prompt; if closed, the stop is flagged and items atomically return to `AVAILABLE`.
- **Immutable audit trail & coordinator view:** Every claim, release, lease extension, expiry, route creation, and delivery writes an `EVENT#` item with actor, reason, before, and after state. The Coordinator screen shows stock totals, needs by category, unclaimed bundles older than 48 hours, and the event log.
- **Privacy by default:** Shelter contact details are stripped from public responses and returned only to authenticated Cognito volunteers.

See `docs/architecture.png` (source: `docs/architecture.svg`) for the full architecture diagram.

---

## 3. Where AWS Fits
| AWS Service | Role in Blanket Run |
|---|---|
| **AWS Amplify Hosting** | Builds and hosts the React 19 + Vite SPA (`apps/web`) directly from GitHub `main`. |
| **Amazon Cognito (Amplify Auth)** | Email sign-in, JWT issuance, and `volunteer` / `coordinator` groups with `HttpUserPoolAuthorizer`. |
| **Amazon API Gateway (HTTP API)** | Routes public reads and JWT-protected mutations with CORS and stage throttling (`50 rps / 100 burst`). |
| **AWS Lambda (11 functions)** | One handler per route with least-privilege DynamoDB IAM grants (`grantReadData` for 5 read-only handlers, `grantReadWriteData` for 6 mutating handlers). |
| **Amazon DynamoDB** | Single-table design (`BlanketRunTable`) with `GSI1`, `PAY_PER_REQUEST` billing, conditional `TransactWriteItems`, and TTL attribute `ttl` for idempotency records. |
| **Amazon EventBridge** | `ExpireLeasesSchedule` runs `expireLeases` every 5 minutes to release expired claims transactionally. |

---

## 4. Concurrency & Verification Results
We validate correctness with three test suites:
- **Unit tests (`npm run test:unit`):** lease expiry math, need version checks, delivery transitions, input validation, 409 race conflict handling, idempotency replay, coordinator-only force release, atomic `NEED_CLOSED` reroute transactions, and shelter contact privacy.
- **50-way race test (`npm run test:race`):** fires 50 parallel claims at one bundle against the real DynamoDB-backed API.
  - Saved output (`docs/concurrency-results.txt`): **`[PASTE: 200: 1, 409: 49]`**
- **Counter consistency test (`npm run test:counter`):** runs mixed parallel claims and releases across multiple rounds and asserts `point.availableCount` equals the actual count of `AVAILABLE` bundles at every checkpoint.
  - Saved output: **`[PASTE: PASS summary]`**

---

## 5. Judge Test Account
- **Email:** `[volunteer-demo@example.com]`
- **Password:** `[Set in Cognito User Pool before submitting]`
- *(To inspect the full coordinator audit log, also create or note a coordinator group account if desired.)*

---

## 6. AI Tools Used
- `[List every AI coding tool used by name, e.g., Google Antigravity / Gemini, etc.]`

---

## 7. Running Cost Estimate
All components run on pay-per-request serverless tiers (DynamoDB on-demand, Lambda free tier, HTTP API, Cognito free tier, EventBridge rule at ~8,640 invocations/month, Amplify Hosting). Under hackathon and judge traffic, estimated cost is **< $1/month**, well within AWS Free Tier credits, with a billing budget alert configured.
