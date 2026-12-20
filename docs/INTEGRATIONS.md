# Integration setup and staging verification

These are optional settings. Production AWS values are read during backend synthesis. Local backend values come from the process running the API. VITE settings are public frontend build inputs and must contain no secrets.

## Pickup and handover codes

Set REQUIRE_HANDOVER_CODE=true in the API environment and restart it. In Deliveries, a coordinator other than the driver issues a six-digit pickup code at the warehouse. The assigned driver enters it before pickup. At the destination a linked shelter operator or a different staff member issues the handover code. Accepted quantity is still confirmed separately.

The code lasts five minutes and is scoped to assignment, version and stage. Five wrong entries require reissue. Issuing a replacement supersedes the previous challenge. A changed delivery version requires a new code. Keep a second operator available for self-dispatch. Do not share codes in screenshots or chat. The local automated suites explicitly control the verification flag. E18 exercises the enabled path.

## Street maps and driving routes

The public map loads Leaflet only on request. VITE_TILE_URL accepts a Leaflet tile template. The default is OpenStreetMap standard tiles. Choose a suitable provider and matching attribution before high-volume deployment. Loading tiles reveals the viewed area to the provider.

Set VITE_ROUTING_URL to the HTTPS origin of an approved OSRM-compatible service that allows browser requests from the app. It must support /table/v1/driving and /route/v1/driving with GeoJSON. No road requests are made until the driver chooses to share coordinates. Test with synthetic locations. Confirm pickup-before-drop-off order, route geometry, reported travel minutes and behavior with the provider unavailable.

The planner minimizes estimated travel time over at most ten actionable visits with fixed deadlines. For larger sets open an individual delivery. A fresh saved position is used for up to one hour, otherwise the first stop is the origin. The local estimate assumes 25 km/h in a straight line. Neither mode includes service time, queues or live traffic. Review opening hours and blocked stops separately.

## Optional AWS integrations

- **SAM_MODEL_ID** selects a regional Bedrock foundation model supporting Converse. Configure access in staging. Signed-in users can opt in per chat session. Sam sends the entered question for classification only. Replies use the current app snapshot. Test a stock question, an urgent request and an unsupported instruction, then deny model access to verify keyword fallback. The model cannot perform mutations.
- **ALERT_TOPICS** is a JSON object mapping inbox keys to existing standard SNS topic ARNs in the deployment region. Keys include staff, a volunteer Cognito subject, shelter#<shelterId> or request#<shelterId>#<category>#<size>. Only configure authorized, consented test subscribers. SNS subscriptions determine the channels, including email, SMS or registered mobile push endpoints. The app does not enroll devices or provision subscriptions.
- When configured, a DynamoDB stream consumer processes new inbox records, routes generic alerts to the matching topic and retries failed invocations. SNS and stream retries can duplicate notices. No case details are included in the outbound text. Exercise each subscribed channel with a synthetic assignment. Verify other topics receive nothing. In isolated staging test a rejected publish, verify the NotificationFailures queue and inspect CloudWatch logs. Restore access and reprocess failed notifications separately from the original delivery. Unset the mapping and redeploy to disable publishing.

## Reports

GET /reports accepts from and to as epoch milliseconds and an optional opaque cursor. It is staff-only. The UI reads 50-event pages on demand and limits displayed history until Show more events. The original /workspace polling no longer downloads the entire audit log. The date range is still aggregated in browser memory. Measure large ranges and workspace data volumes under staging load before production.

The seven-day forecast uses the daily rate of positive increases in recorded requests over the selected interval. Reductions and initial seeded balances are excluded from the growth rate. Estimated shortage = unallocated open quantity + forecast growth − available stock, floored at zero. It is an indicative planning baseline, not an automatic allocation. Use all locations and a bounded date range.

## Staging race

Use a disposable AWS stack and two independent volunteer tokens with spare capacity. Set STAGING_API to its HTTPS API base, STAGING_CONFIRM to its exact hostname, POINT_ID, BUNDLE_ID and SHELTER_ID to a compatible synthetic fixture, and AUTH_TOKEN and SECOND_AUTH_TOKEN through a protected shell. Keep downstream real recipients disconnected.

Run `npm run test:staging`. The test races 50 requests, expects one success, verifies the winning owner and committed demand, then cancels the known winning reservation and checks restoration. It leaves audit, inbox and retry records. A timeout can hide the winner. Inspect that bundle before retrying. Run all [AWS release gates](END_TO_END_TEST_PLAN.md) before promotion. No live stack is required for the local automated suite.
