> **Current release** — See [Operations and API changes](OPERATIONS.md) and the [end-to-end test plan](END_TO_END_TEST_PLAN.md). The historical design below predates assignment-based pickup and receipt confirmation. Use the current guide for routes, permissions and deployment.

# Blanket Run Demo Script (< 3 Minutes)

1. **0:00 – 0:20 | Problem & Live URL**
   - Explain the problem in one sentence: winter donations pile up at collection points while shelters scramble on chat and volunteers double-book empty bins.
   - Show the live Amplify Hosting URL.

2. **0:20 – 1:00 | Live Stock & Shelter Needs (DynamoDB)**
   - Show the Home screen listing collection points (available bundle counts) and shelter needs sorted by urgency.
   - Open a Collection Point to show grouped bundles and filters; open a Shelter to show open needs and volunteer-only contact protection.

3. **1:00 – 1:40 | Claim Race & Event Trail**
   - Open two browser windows side by side on the same Collection Point.
   - Click **Claim bundle** in both at once: one succeeds with a 45-minute lease, the second rolls back optimistic UI and shows `"Just taken"` with alternatives.
   - Open **Coordinator** view to show the immutable `EVENT#` audit log item.

4. **1:40 – 2:20 | Route Warnings & AWS Console**
   - Build a route in **My Route** (snapshotting the shelter need version).
   - Bump the need in DynamoDB (`npx tsx seed/seed.ts --bump-need ...`), then click **Mark delivered** to trigger `"Deliver anyway, or reroute these items?"`.
   - Briefly show AWS Lambda, API Gateway, DynamoDB (`BlanketRunTable`), and EventBridge in the AWS Console.

5. **2:20 – 2:50 | Concurrency Proof**
   - Show `docs/concurrency-results.txt` from `tests/concurrency/race.test.ts`: `200: 1, 409: 49`.
