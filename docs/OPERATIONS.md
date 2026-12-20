# Blanket Run | Operational workflow

Use the [acceptance plan](END_TO_END_TEST_PLAN.md) for setup, fixtures, test commands and release checks. The project is configured for a single relief network. Coordinators have network-wide access.

## Working through a delivery

1. A coordinator uses **Locations** to register a collection point and a verified receiving shelter. A user signs in once to create a profile. An admin opens **Users** to bind a shelter operator to that shelter. First sign-in initializes staff roles from Cognito groups. Subsequent coordinator and shelter permissions come from the application profile. Administrator membership requires the Cognito admin group.
2. In **Inventory**, enter inspected counts and a bundle size. Rejected items stay off the shelf. Smaller bundles can be split from available lots. A reason is mandatory for removing damaged stock.
3. In **Requests**, the receiving shelter or a coordinator publishes one cumulative requirement per shelter, category and size. Edits include items already received. Closing removes unmet demand. Reopening requires a total above historical receipts.
4. **Find deliveries** ranks eligible matches by urgency, deadline and straight-line distance. The coordinator can dispatch an offer or handle a pickup personally. Offers last ten minutes and consume no stock until accepted. Check displayed hours manually. A saved one-time location helps rank volunteers for one hour. Clear it in Profile to remove the stored position.
5. **Deliveries** lists independently versioned stops. A volunteer confirms pickup at the point, then confirms handover at the destination. A shelter operator or coordinator enters accepted quantity. A short receipt requires a reason and leaves the remainder in driver custody until inspected back at the warehouse.
6. If demand falls below commitments, suspend pickup or handover. Redirect a complete bundle to an eligible alternative, cancel an uncollected reservation or request a physical return. Closing a requirement never places transported stock back on the shelf.
7. **Operations** highlights unresolved issues, old assignments and stock mismatches. **Reports** exports filtered audit data. Current events use RESERVE, ACCEPT, PICKUP, HANDOVER, RECEIPT and RESTOCK. **Alerts** shows up to 100 recent messages. Summary data refreshes every 15 seconds when signed in and 30 seconds otherwise. The point detail page polls every 15 seconds.

## Contract

React uses the public points, bundles and needs routes for browsing. Cognito protects GET /workspace and POST /actions/{action}. Commands take a JSON object and a fresh Idempotency-Key per logical action. Retry the same URL with identical JSON and the same key after ambiguous transport failure. Reusing the key with a changed body returns 409. A new attempt after a conflict should reload the workspace first.

| Action | Required or relevant body fields |
|---|---|
| profile | version, name, available, capacity, area, vehicle, share and optional lat/lng |
| access | userId, version, role, suspended, shelterId for shelter users |
| point / shelter | name, address, hours, lat, lng, leaseMinutes or contact. Include id and version for edits |
| donation | pointId, category, size, condition, received, accepted, bundleSize. Up to 95 bundles per atomic receipt |
| split / adjust | pointId, bundleId, version, qty, reason for adjustment |
| request | shelterId, category, size, version (0 on creation), urgency, requestedQty, optional deadline, partial, minCondition, instructions and closed |
| reserve / offer | pointId, bundleId, bundleVersion, shelterId, needVersion, volunteerId for offer |
| accept / decline / extend / cancel | assignment id and version, reason for forced cancellation |
| pickup / handover | id, version, current needVersion |
| reroute | id, version, target shelterId, target needVersion |
| receipt | id, version, accepted qty, reason if incomplete |
| return / issue / resolve | id, version, reason |
| restock | id, version, damaged count, reason containing inspection notes |
| read | empty object to advance inbox read timestamp |

The protected claim, release and extend URLs adapt to assignments. A claim without a target selects a compatible request. GET /me/route projects active assignments. **POST /routes and POST /routes/{id}/stops/{stopId}/deliver have been retired.** Old clients must upgrade. Legacy handler source remains for reference and regression tests. API registration lives in amplify/backend.ts.

## Persistence and consistency

The single DynamoDB table retains POINT and SHELTER metadata, BUNDLE and NEED rows. Additional partitions include PEOPLE by user, RUNS by assignment, RECEIPT#id, RETURN#id and INBOX#recipient. Donation receipts live under their point. Audit and retry rows share the transaction. Each state mutation compares the previously read version, including demand and driver load where changed. Pickup and handover additionally guard demand version. The scheduler only expires OFFERED or RESERVED assignments. The pickup period defaults to the point setting with optional LEASE_MINUTES override.

Outstanding demand equals requested less accepted. New allocation capacity equals outstanding less committed, floored at zero. Commitments persist until cancellation, expiry, redirection, return initiation or receipt. Partial receipts split off the accepted quantity. A completed assignment is backed by a receipt. Physical returns keep the driver load until inspection.

## Deployment and migration

- Rehearse in disposable staging. Back up the existing table, pause legacy writes and inspect legacy CLAIMED records against physical stock, active drivers and shelters. Complete or cancel confirmed pre-pickup work using the old system before cutover. Keep ambiguous stock unavailable pending manual reconciliation. There is no automatic legacy custody conversion. Do not reseed live data.
- Existing open need rows without reservation counters start at zero commitments. Preserve historical fulfillment separately if the prior total is unknown. Browser-only assignments do not constitute custody records.
- Configure Cognito, explicit ALLOWED_ORIGIN values and production frontend outputs. Keep local mode off. Deploy frontend and API together. Verify alarm routing for Lambda errors, authorization, counters and cross-session updates. Connect alarm actions to the appropriate operator before live deployment.
- For rollback pause writes, compare all post-cutover movements with receipts and custody, then restore a compatible frontend/API/table combination in isolation. Reconcile any intervening work before resuming dispatch. Never restart the old scheduler over unresolved active stock.
- Current limits include aggregate workspace reads across operational history and client-side reporting. Query pagination is internal. Measure cost and response size before expanding. Move high-volume history into paged endpoints and summaries when needed. See [integration settings and verification](INTEGRATIONS.md) for optional external notifications, maps, routing, code verification, forecasting, assistant classification and the staging runner. Reports now use a separate date-range query with 50-event pages. Large exports still aggregate the selected range in the browser.
