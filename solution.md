> **Current release** — See [Operations and API changes](docs/OPERATIONS.md) and the [end-to-end test plan](docs/END_TO_END_TEST_PLAN.md). The historical design below predates assignment-based pickup and receipt confirmation. Use the current guide for routes, permissions and deployment.

# Blanket Run — Complete Solution Overview

## 1. Problem Statement
In winter relief operations, donated blankets and jackets arrive in bulk at collection points (warehouses) with no shared, real-time view of what is on hand. Shelters post urgent needs via fragmented channels (phone or chat), and volunteers frequently double-book pickups, drive to empty bins, or miss changing shelter needs while en route.

## 2. How Blanket Run Addresses the Problem
Blanket Run provides a unified, concurrency-safe platform for **donors/coordinators**, **volunteers**, and **shelters**:

1. **Live Inventory & Shelter Needs (`HomeScreen` + `LiveMapView`):**
   - Displays real-time bundle counts per collection point and open shelter needs sorted by urgency (`HIGH`, `MEDIUM`, `LOW`).
   - Includes a realistic **Live Locations Map** plotting warehouses (`📦`), shelters (`🏠`), and available volunteers (`🚗`).
2. **Zero Double-Claims Under Concurrency (`claimBundle`):**
   - Claims use a DynamoDB conditional write (`status = AVAILABLE AND version = expectedVersion`) inside a `TransactWriteItems` transaction.
   - If two volunteers claim the same bundle simultaneously, one succeeds and the other receives `409 Conflict` with alternative bundles.
   - Every mutating request includes an `Idempotency-Key` header to prevent duplicate claims on network retries.
3. **Priority Volunteer Assignment & Role-Based Instructions (`PointDetailScreen` + `MyRouteScreen`):**
   - Once a claim is issued, `pickPriorityVolunteer` assigns the delivery to the nearest **Available** volunteer.
   - The volunteer's **My Route** view displays step-by-step **Assigned Delivery Instructions** and a **Volunteer Activity Summary** graph.
4. **Lease Expiry Alarm & Auto-Release (`LeaseAlarmBanner` + `expireLeases`):**
   - Claims carry a 45-minute lease (`leaseExpiresAt`).
   - Volunteers receive a visual + audio **Lease Expiry Alarm** within 10 minutes of expiry, with one-click **Extend Lease**.
   - An EventBridge rule runs `expireLeases` every 5 minutes to automatically release unclaimed/expired stock back to `AVAILABLE`.
5. **Versioned Shelter Needs & Route Delivery Checks (`deliverStop` + `ShelterDetailScreen`):**
   - Routes snapshot each shelter need's `version` at creation time.
   - On delivery, if a shelter's need was lowered or closed, the UI flags the discrepancy so the volunteer can deliver anyway or reroute.
   - `ShelterDetailScreen` also supports **− / + quantity order** controls for fulfillment.
6. **Admin Operations, Manual Fulfillment & Work Summary Reports (`CoordinatorScreen`):**
   - **Admin Operations Overview:** Tracks *Orders in Progress*, *Open Requests (Items)*, *Pending Pickups (Bundles)*, and the *Volunteer Roster* (availability & location).
   - **Manual Fulfillment:** Lists open orders sorted by criticality (`HIGH` → `MEDIUM` → `LOW`) with direct **Manual Fulfill (-1)** controls.
   - **Work Summary Report:** Layman-friendly **Daily / Weekly / Monthly** dropdown with color-coded metrics and horizontal bar charts.
7. **Multilingual Assistant — "Sam the Saviour" (`SamChatbot`):**
   - Floating multilingual chatbot (`EN`, `HI`, `ES`, `FR`) helping volunteers and coordinators query live stock, shelter needs, routes, and lease rules.

## 3. Technical Architecture
- **Frontend:** React 19 + Vite + TypeScript (`apps/web`)
- **Auth:** AWS Amplify Auth (Cognito) with `volunteer`, `coordinator`, and `admin` groups (plus `VITE_LOCAL_MODE=true` for local development)
- **API & Compute:** Amazon API Gateway HTTP API + AWS Lambda (`amplify/functions/*`)
- **Database:** Single-table Amazon DynamoDB (`BlanketRunTable` with `GSI1` and TTL)
- **Scheduled Jobs:** Amazon EventBridge (`expireLeases` every 5 minutes)
- **Testing:** Vitest unit tests (`tests/unit`) and TypeScript/Vite production build (`npm run build:web`)
