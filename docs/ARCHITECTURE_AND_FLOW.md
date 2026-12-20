> **Current release** — See [Operations and API changes](OPERATIONS.md) and the [end-to-end test plan](END_TO_END_TEST_PLAN.md). The historical design below predates assignment-based pickup and receipt confirmation. Use the current guide for routes, permissions and deployment.

# Blanket Run — Architecture & User Flow

## 1. System Architecture

Blanket Run is built as a serverless web application on **AWS Amplify Gen 2**, with a local development server for offline testing.

| Layer | AWS / Production | Local Dev (`apps/web/.env`) |
|---|---|---|
| **Frontend** | React 19 + Vite SPA (`apps/web`) hosted on Amplify Hosting | Vite dev server (`http://localhost:5173`) |
| **Auth** | Amplify Auth (Amazon Cognito User Pool) with `volunteer`, `coordinator`, and `admin` groups + JWT authorizer | Local preset/email auth (`VITE_LOCAL_MODE=true`) |
| **API** | Amazon API Gateway HTTP API (`BlanketRunHttpApi`) routing to AWS Lambda functions (`amplify/functions/*`) | Local server (`scripts/local-server.ts` at `http://localhost:3001`) |
| **Database** | Single-table Amazon DynamoDB (`BlanketRunTable`) with `PK`, `SK`, TTL (`ttl`), and `GSI1` (`GSI1PK`, `GSI1SK`) | In-memory seeded store in `local-server.ts` |
| **Scheduled Jobs** | Amazon EventBridge rule running `expireLeases` every 5 minutes | `POST /_local/expire-leases` helper route |

### Core Data & Concurrency Guarantees
- **Single-Table DynamoDB Design:** Stores Collection Points (`POINT#<id>` / `META`), Bundles (`POINT#<id>` / `BUNDLE#<id>`), Shelters (`SHELTER#<id>` / `META`), Shelter Needs (`SHELTER#<id>` / `NEED#<cat>#<size>`), Claims (`VOL#<userId>` / `CLAIM#<bundleId>`), Routes (`ROUTE#<id>` / `META`), Events (`EVENT#<id>` / `<ts>#<action>`), and Idempotency records (`IDEM#<key>` / `RESULT`).
- **Conditional Writes (`409 Conflict`):** Claiming a bundle uses a conditional DynamoDB `UpdateItem` (`status = AVAILABLE AND version = expectedVersion`) so two volunteers cannot claim the same bundle simultaneously.
- **Transactional Updates:** Stock changes (`claimBundle`, `releaseClaim`, `deliverStop`, `expireLeases`) use `TransactWriteItems` to atomically update the bundle, point `availableCount`, claim record, and/or shelter need `openQty`.
- **Idempotency & Audit Trail:** Mutating requests require an `Idempotency-Key` header (stored for 24h) to prevent duplicate actions on retries, and every state change writes an audit event.

---

## 2. Step-by-Step User Flow

1. **Browse Public Inventory & Needs (Home View)**
   - Users open the app and view **Collection Points** (with `availableCount` of bundles) and **Shelters** (with open needs sorted by urgency) via `GET /points` and `GET /needs` (public routes, no sign-in required).
2. **Sign In (Volunteer / Coordinator / Admin)**
   - Clicking **Sign In** opens `AuthDialog`.
   - In production, users authenticate via Cognito; in local mode, users sign in with preset roles (Volunteer, Volunteer 2, Coordinator, Admin) or local credentials.
3. **Inspect Point & Claim a Bundle**
   - Selecting a collection point fetches its bundles (`GET /points/{id}/bundles`, filterable by category/size).
   - Clicking **Claim** sends `POST /bundles/{id}/claim` with an `Idempotency-Key`.
   - The backend atomically transitions the bundle from `AVAILABLE` → `CLAIMED`, decrements the point's `availableCount`, and creates a **Claim** with a **45-minute lease** (`leaseExpiresAt`).
   - If another volunteer claimed it first, the API returns `409 Conflict` and the UI prompts with alternatives.
4. **Manage Active Claims (Extend or Release)**
   - While en route, the volunteer can **Extend Lease** (`POST /claims/{bundleId}/extend`) to push back `leaseExpiresAt`, or **Release** (`POST /claims/{bundleId}/release`) to return the bundle to `AVAILABLE`.
   - If a volunteer forgets and the 45-minute lease expires, the scheduled `expireLeases` job automatically releases the bundle back to `AVAILABLE`.
5. **Build a Delivery Route**
   - The volunteer creates a route (`POST /routes`) with ordered stops targeting specific shelters.
   - The route snapshots each shelter need's current `version` at creation time.
6. **Deliver Stop & Version Check**
   - Viewing **My Route** (`GET /me/route`) shows live stop statuses and warnings if a shelter's need changed or a bundle was lost.
   - Marking a stop delivered (`POST /routes/{id}/stops/{stopId}/deliver`) compares the shelter need's current `version` against the route's snapshot:
     - **Unchanged:** Transactionally marks the bundle `DELIVERED`, decrements the shelter need's `openQty`, and completes the stop.
     - **Lowered / Closed:** Flags the discrepancy so the volunteer can choose to deliver anyway or reroute the items.
7. **Coordinator Oversight**
   - Coordinators/Admins can inspect overall stock by category, spot unclaimed bundles older than 48 hours, and review the audit event log (`GET /events`).

---

## 3. Flow Diagram

```mermaid
flowchart TD
    A["User opens Blanket Run"] --> B["Home View: GET /points & GET /needs (Public)"]
    B --> C{"Signed In?"}
    C -- No --> D["AuthDialog: Cognito or Local Mode"]
    D --> E["Select Collection Point (GET /points/:id/bundles)"]
    C -- Yes --> E

    E --> F["Click Claim (POST /bundles/:id/claim + Idempotency-Key)"]
    F --> G{"DynamoDB Conditional Write:\nAVAILABLE & version match?"}
    G -- "No (409 Conflict)" --> H["Show 'Just taken' + Alternatives"]
    H --> E
    G -- "Yes (200 OK)" --> I["Bundle: CLAIMED\nPoint availableCount - 1\n45-min Lease Created"]

    I --> J{"While En Route"}
    J -- "Need more time" --> K["Extend Lease (POST /claims/:id/extend)"]
    K --> J
    J -- "Cancel pickup" --> L["Release Claim (POST /claims/:id/release)"]
    J -- "45-min timeout" --> M["EventBridge (5 min): expireLeases"]
    L --> N["Bundle: AVAILABLE\nPoint availableCount + 1"]
    M --> N

    J -- "Ready to deliver" --> O["Create Route (POST /routes)\nSnapshots Shelter Need versions"]
    O --> P["My Route View (GET /me/route)"]
    P --> Q["Mark Stop Delivered\n(POST /routes/:id/stops/:stopId/deliver)"]

    Q --> R{"Need Version ==\nRoute Snapshot?"}
    R -- "Unchanged" --> S["Transaction: Bundle DELIVERED,\nNeed openQty - n, Stop Complete"]
    R -- "Lowered / Closed" --> T["Flag Warning in UI:\nDeliver anyway or Reroute"]
```
