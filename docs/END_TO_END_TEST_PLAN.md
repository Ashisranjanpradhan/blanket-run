# Blanket Run | End-to-end verification and release checklist

## Scope and execution

Validate each custody change against the volunteer, shelter and coordinator views. A success toast alone is insufficient. Confirm the resulting quantity, owner, status, event and next allowed action. All quantities below count individual items unless explicitly labeled bundles.

Use Node 24 and the repository lockfiles. From the project root in PowerShell run the following on a clean checkout.

~~~powershell
npm.cmd ci
npm.cmd --prefix apps/web ci
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run test:browser
~~~

- The unit suite includes legacy handler tests. The [HTTP suite](../tests/e2e/workflow.test.ts) tests current routes on a fresh loopback server with the in-memory DynamoDB adapter. It creates its own sessions, resets before each case and closes after the suite.
- [Playwright](../tests/browser/dispatch.spec.ts) runs each browser case in desktop Chrome and an emulated Pixel 7 viewport. On Windows use installed Chrome. Elsewhere install Chromium with `npx playwright install chromium` or set `PW_CHANNEL` to an installed channel. Reserve ports 3891 and 5187. The runner starts its own servers and resets only its test dataset. Never point the reset helper at shared data.
- Run one workflow using `node --import tsx --test --test-name-pattern E06 tests/e2e/workflow.test.ts`. Run one browser case with `npm.cmd run test:browser -- --project=mobile -g B04`. Inspect a failed trace locally using `npx playwright show-trace <trace.zip>`. Traces may contain test session data.
- For manual local runs set VITE_LOCAL_MODE=true and VITE_API_URL=http://127.0.0.1:3001 in apps/web/.env. Start `npm run dev:api` and `npm run dev:web` in separate terminals. Use independent browser profiles for concurrent users. Restart the local API between independent cases. Local data is disposable.
- **Fixtures** — V1 and V2 are the two volunteer presets. C is Coordinator, A is Admin, S is Railway shelter. North Hall has seven available bundles including bnd-001 (10 blankets) and bnd-002 (8 blankets). Railway needs 30 blankets, Bus Terminal 24. Each starts with zero allocated. A fresh database has 20 bundles across three points, four shelters and eight needs.
- **Evidence** — Record build SHA, environment, date, operator, case ID, result (pass/fail/blocked), actual values, request or assignment IDs and defect link. Keep personal information out of exported evidence. An unexecuted case is pending.

## Release scenario E01 · P0

Use the newly published receipt ID to isolate quantities from seed stock. Inspect C's Reports after each mutation and refresh the other role before proceeding.

| Step | Action | Expected result |
|---|---|---|
| 1 | C receives 100 good one-size blankets at North Hall, accepts all, bundle size 10 | 10 new bundles. Available bundle count rises from 7 to 17 |
| 2 | V1 and V2 each reserve one new bundle for Railway | 80 items available from receipt. Railway has 20 committed, 10 left to allocate |
| 3 | V1 confirms pickup | 10 in transit, 10 awaiting pickup. No second warehouse decrement |
| 4 | S edits total to 15 | Commitments exceed demand by 5. Handover is blocked and affected drivers need review |
| 5 | V2 redirects 10 to Bus Terminal | Railway has 10 committed and 5 free. Bus Terminal has 10 committed and 14 free. Neither item is restocked |
| 6 | V1 confirms handover. S accepts 10 | Railway outstanding 5. V1 load zero |
| 7 | V2 collects and hands over. C confirms 10 for Bus Terminal | Bus Terminal outstanding 14. V2 load zero |
| 8 | C splits another donated bundle into 5 and 5. V1 delivers one half to Railway. S confirms 5 | Railway fulfilled. No outstanding assignment from this receipt |
| 9 | Sum only lots referencing the new donation, including split children | 75 available + 25 delivered = 100. No missing inventory, reservations or residual volunteer load |

## Automated API regression cases

Each E case starts from the fixtures above. The suite checks point counters against available bundle rows, demand commitments against assigned lots and driver load against physical and reserved quantities where applicable.

| ID | Setup and execution | Expected result |
|---|---|---|
| E02 | Race 50 distinct keys across V1 and V2 for bnd-001 | One 200, 49 conflicts, one 10-item commitment |
| E03 | Submit three parallel identical intake requests with one key. Change accepted quantity using the same key | One receipt and audit event, identical original IDs, changed payload gets 409 |
| E04 | Reduce Railway to 10, retry stale edit, race 10 and 8 against those 10, then target a nonexistent jacket need | Stale update rejected, one reservation succeeds, incompatible target rejected |
| E05 | Pick up first lot, reserve a second, force expiry sweep. C attempts cancellation of in-transit stock | Only pending reservation released, active custody retained, cancellation rejected |
| E06 | Hand over 10, accept 6, return 4. V1 attempts inspection then C rejects one damaged item | Driver holds four until C confirms. Three become available, six delivered, one rejected |
| E07 | Try anonymous workspace, volunteer intake, wrong shelter edit, another driver's pickup, self-receipt, role elevation and suspended access | 401 or 403 as applicable. Public contacts hidden and another volunteer's work absent |
| E08 | Offer to V2. V1 tries to accept. V2 declines. Repeat, accept, extend, then C cancels first without and then with reason | Offer alone reserves nothing. Only V2 accepts. Forced cancellation needs a reason and frees stock |
| E09 | Same volunteer concurrently picks up two different stops and hands both over. Confirm one twice then complete the other | Both states persist. Second receipt rejected. Both completed |
| E10 | Close Railway during transit, attempt handover, report and resolve issue, return and inspect, reopen to 20 | No closed-destination handover. Stock restored after inspection. New demand visible |
| E11 | Reject 101 accepted from 100, then accept 95. Split whole remainder, remove with and without reason | Invalid quantities rejected. Nine lots of 10 and one of 5. Valid removal reconciles |
| E12 | Set V2 capacity to 4. Try reserving 10 against capacity and a separate 4-item request. Use a short reservation and wait past expiry | Capacity and excessive allocation fail. Pickup and extension rejected before scheduler runs |
| E13 | Register point and shelter, try invalid latitude, post exact 8-item request twice, offer 5 and then 8 from new intake | Invalid coordinates, duplicates and undersized lot rejected. Pickup uses 25-minute point policy. Owner sees contact |
| E14 | A binds V2 to Bus Terminal. Edit both shelters, suspend V2 and retry protected reads and writes | Only Bus Terminal editable before suspension. All protected reads and profile changes denied afterwards |
| E15 | Expire an offer, extend reservation, retry stale cancel, lower demand, check notification and mark read | No stale transition. Alert reflects four outstanding. Read timestamp persists |
| E16 | Omit retry key, attempt retired route POST, then race pickup and cancellation | 400 and 404 locally. Exactly one competing transition commits |
| E17 | Use compatibility claim and release 26 times. Check personal route, audit and V2 visibility | 52 events retained, no leakage to V2 and original availability restored |

## Automated browser cases

| ID | User journey | Expected result |
|---|---|---|
| B01 | V1 selects Railway bnd-001, reloads, collects and hands over. Separate S session confirms. V1 refreshes history | No inventory admin button, persisted assignment, completed history shows 10 accepted |
| B02 | C receives 21, accepts 19, opens reports, downloads CSV and signs out | 22 available bundles, 19 accepted, export named blanket-run.csv, Reports hidden on logout |
| B03 | Guest opens locations, inspects first point and selects matching requests | Directions available, no horizontal document overflow, sign-in dialog appears |
| B04 | S changes blanket total to 23, closes, reloads and reopens at 15 | Updated, closed and reopened states survive navigation |
| B05 | A assigns V2 to Bus Terminal. Sign out and sign in as V2 | Shelter workspace displays the assigned shelter and no user administration |

## Extended coverage

| ID | Action | Expected |
|---|---|---|
| E18 | Require codes. Try issuing as driver and wrong role, submit five wrong codes, request a replacement, reuse at handover and finish with shelter code | Issuer checks, attempt cap, stage isolation and receipt reconciliation hold |
| B01 extension | Open Plan my trip before pickup and calculate locally | Pickup comes before delivery and estimate is labeled |
| U01–04 | Run planning tests with asymmetric times, infeasible deadline, simulated driving route and 503 | Shortest feasible ordering, no invalid order, correct units and local fallback |
| U05 | Project net new requests from positive increments over 14 days | 8 new over 14 days projects 4 over 7. With 7 open and 5 available, gap is 6 |
| U06–07 | Simulate SNS stream records and Bedrock classifier responses | Only configured inbox inserts produce generic notices. Unsupported model output becomes unknown |
| AWS08 | Follow [integration checks](INTEGRATIONS.md) in isolated staging | Confirm actual provider delivery, access controls, failure handling and rollback before enabling features |

## Additional manual acceptance cases

These cases require human review or a separate AWS sandbox. They are not covered by the automated pass count.

| ID / priority | Setup and procedure | Pass condition |
|---|---|---|
| M01 P0 | Register fresh volunteer, enter incorrect OTP, request another and verify. Sign out, sign back in | Wrong OTP denied. Correct OTP gives only volunteer access. Previously protected views clear |
| M02 P0 | V1 and V2 open same lot. V1 accepts. V2 clicks before refresh | Conflict communicated, stale choice disappears on refresh, V2 has no assignment |
| M03 P0 | Drop response after accepting intake. Restore transport and retry identical form without reloading | Same ID returned, no duplicate lots or report count |
| M04 P0 | Submit 0, negative, fractional, oversized and over-95-bundle receipts plus a valid fully rejected receipt | Invalid inputs produce no stock or partial writes. All-rejected receipt creates no available lot |
| M05 P0 | C edits hours and pickup minutes. Another C session submits stale location form | Saved data survives reload. Stale edit rejected. New reservations use saved policy unless environment override applies |
| M06 P0 | Create same category/size at a different shelter. Set min condition new, deadline in future, then try good stock and a past deadline | Only correct quality appears, past deadline rejected, independent demands preserved |
| M07 P0 | During transit reduce need, attempt stale handover and redirect to insufficient demand | Stale actions blocked. Original driver and reservation retained until valid resolution |
| M08 P0 | Reject entire receipt with reason. Inspect all as damaged | No delivered credit. No available lot. Load returns to zero and rejection is recorded |
| M09 P0 | Attempt two concurrent receipts against one handover from C and S, then retry the winning key | Exactly one receipt, correct outstanding balance and original response replayed |
| M10 P0 | V1 signs out and V2 signs in on same browser. Inspect history, contacts, alerts, assistant and deep link for V1 | V1 data cleared. Unauthorized assignments inaccessible |
| M11 P1 | Enter a 10-minute reservation window, mute chime, extend and inspect second session | Visible reminder, no further sound while muted, deadline synchronizes |
| M12 P1 | Decline location permission, then share once, save and clear. View as C and V2 | No consent required for self-claim. C can rank eligible volunteers. V2 never sees V1 coordinates. Clear removes stored position |
| M13 P1 | Compare report custom date and point filters with exported events, including partial receipts | Accepted totals reflect only included receipt events. CSV opens as text without executable spreadsheet formulas |
| M14 P1 | At 320 px and 200% zoom use keyboard only through sign-in, reservation, alerts and cancellation | Labels and focus visible, controls reachable, no obstructed action or lost confirmation |
| M15 P1 | Disable network during polling then reconnect and focus tab | Stale-data warning visible, no false success, successful refresh clears error |
| M16 P1 | Use Sam in EN, HI, ES and FR for supported stock and demand keywords. Compare with overview. Open directions for both endpoints | Matching totals, correct destination coordinates. No automated state changes |
| M17 P0 | C accepts a personal delivery, completes pickup and handover, S confirms | Same stock and demand effects as V1, audit attributes each step correctly |
| M18 P1 | C reviews stock older than 48h and a reported delay, then resolves with reason | Correct age flag, issue detail and corresponding audit entry |

## AWS staging and release gates

Use an isolated account or stack and synthetic data. Do not run the seed, contention or failure exercises against live operations.

| ID | Procedure | Required evidence |
|---|---|---|
| AWS01 | Deploy fresh stack, configure exact allowed origins and Cognito clients, test direct unauthenticated and suspended requests | Correct CORS, JWT checks, role separation and no local helper endpoints |
| AWS02 | Run `npm run test:race` against a fresh compatible bundle and `npm run test:counter` on a separate fixture. Supply API_URL, AUTH_TOKEN, POINT_ID, BUNDLE_ID and BUNDLE_VERSION through the shell. Repeat E02 with two identities | One success and 49 conflicts, expected winners and releases each round, counters reconcile after index convergence. A single token script alone does not prove two-user isolation |
| AWS03 | Repeat E01, E03, E09 and M09 with real DynamoDB. Force a conditional failure halfway through a proposed transaction | No partial changes. Compare base records, events and retries after index convergence |
| AWS04 | Use a one-minute lease, collect one of two lots, wait through actual EventBridge execution | Expiry blocked at deadline. Only uncollected supply restored by next successful sweep |
| AWS05 | Create enough events for multiple DynamoDB pages. Measure workspace bytes, p95 response time and throttles at representative concurrent load | Complete totals and no truncation. Block rollout if expected traffic exceeds request capacity or response limits |
| AWS06 | In disposable staging inject a failed scheduled invocation, check alarms, restore service and replay sweep | Alarm observed and recovery confirmed. Repeated sweeps conserve inventory |
| AWS07 | Restore backup to separate table, reconcile legacy claims and compare balances before and after cutover rehearsal | All physically held stock accounted for, no duplicate availability, reproducible rollback and signed reconciliation |

**Release rule** — Stop on any incorrect stock balance, duplicated receipt, unauthorized operation, lost custody or unexplained write. Require all P0 cases and AWS gates to pass before live use. Record owners and agreed dispositions for remaining P1 defects. Keep live provider checks outside the local pass count.
