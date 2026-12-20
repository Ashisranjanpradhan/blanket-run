> **Current release** — See [Operations and API changes](docs/OPERATIONS.md) and the [end-to-end test plan](docs/END_TO_END_TEST_PLAN.md). The historical design below predates assignment-based pickup and receipt confirmation. Use the current guide for routes, permissions and deployment.

# Blanket Run

Turn donated blankets and jackets into useful deliveries. Blanket Run shows what each collection point holds, what nearby shelters need, and which pickups volunteers have claimed. It keeps stock accurate when two volunteers claim the same bundle, and it warns a volunteer on a route when a shelter's need has changed.

**Built for:** Winter Hacks, event 03 of the Bharat Builds Tour by WeMakeDevs in collaboration with AWS Builder Center.
**Team:** 1 to 4 members (team "Hack_a_thon")
**Category focus:** social impact (reducing waste, helping shelters in winter)

| Layer | Service | Role |
|---|---|---|
| Frontend + hosting | AWS Amplify Hosting | React + Vite SPA, deployed from GitHub |
| Auth | Amplify Auth (Cognito) | Email sign-in, `volunteer` and `coordinator` groups |
| API | Lambda (via Amplify Gen 2 `defineFunction`) behind an HTTP API | Claim, release, extend, route, deliver |
| Data | Amazon DynamoDB | Points, bundles, shelters, needs, claims, routes, events |
| Scheduled work | EventBridge rule | Releases expired claims every 5 minutes |

> **Rules that shape this project (from the Bharat Builds Tour rulebook):**
> - Start the code when the hackathon opens. Anything committed before that does not count, and a repo whose history does not match the event dates disqualifies the team. This repo must be created fresh at the start.
> - The project must use AWS, and the demo video must show it.
> - One submission per team: public repo + demo video (under 3 minutes, on YouTube, public or unlisted) + writeup (problem, build, where AWS fits, AI tools used).
> - Judges score only what is submitted. There is no live demo, so the video and writeup must carry the demo.

---

## 1. Problem and Goals

**Problem.** Donations arrive in bulk at collection points with no shared picture of what is on hand. Shelters post needs by phone or chat. Volunteers double-book pickups and drive to empty bins.

**Goals for the hackathon**
1. One live view of stock per collection point, by category, size, and condition.
2. One live view of open shelter needs, with quantities and urgency.
3. Volunteers can claim a bundle, release it, extend the claim, and mark it delivered.
4. No double claims, no negative stock, no silent overwrites.
5. A volunteer on a route sees a warning if a need changed or a bundle was taken.

**Non-goals:** payments, donor accounts, multi-driver route optimization, native mobile apps, offline mode.

**Scope for four days:** the MVP is Phases 0 to 4 below. Stretch goals run only after the concurrency test passes and the demo video is recorded.

---

## 2. Core Concepts

- **Collection point:** where donations are stored (a church hall, a warehouse bay).
- **Bundle:** a fixed group of items for one pickup (e.g., 10 blankets, condition "good"). Bundles are the unit that gets claimed.
- **Shelter:** a receiving site with **needs** (category, size, quantity, urgency, version).
- **Claim:** a volunteer's reservation of a bundle, with a lease expiry.
- **Route:** an ordered list of claimed bundles and target shelters for one volunteer.

---

## 3. The Hard Problem: Accurate Stock Under Concurrency

Four rules govern correctness.

### 3.1 Claims are conditional writes, never read-then-write

A bundle moves from `AVAILABLE` to `CLAIMED` in one DynamoDB `UpdateItem` with a condition:

```
ConditionExpression: #status = :available AND #version = :expectedVersion
UpdateExpression:    SET #status = :claimed, claimedBy = :vol,
                         leaseExpiresAt = :lease, #version = #version + :one
```

If two volunteers claim at the same moment, one write succeeds and the other fails with `ConditionalCheckFailedException`. The Lambda returns `409 Conflict` with the current bundle, and the UI shows "Just taken, here are the alternatives."

### 3.2 Stock changes are transactions

Changes touch several records at once, so they use `TransactWriteItems`. Either all succeed or none do.

- **Claim:** bundle `AVAILABLE → CLAIMED`, point `availableCount -= n`, claim item created.
- **Release or lease expiry:** bundle `CLAIMED → AVAILABLE`, point `availableCount += n`, claim deleted.
- **Delivery:** bundle `CLAIMED → DELIVERED`, need `openQty -= n` (with version bump), route stop marked complete.

Counters never go negative: each decrement carries `availableCount >= :n` as a condition.

### 3.3 Leases prevent stranded stock

Each claim has `leaseExpiresAt` (default 45 minutes, configurable per point). An EventBridge rule runs `expireLeases` every 5 minutes and releases expired claims through the same transactional path. A volunteer still driving can call **extend lease**, which is a conditional write on the claim owner.

### 3.4 Shelter needs are versioned; routes check them

Each need carries `version` and `updatedAt`. A route snapshots the need versions it was built against. When a volunteer marks a stop delivered, the API compares versions:

- **Unchanged:** delivery proceeds.
- **Lowered** (shelter got supplies elsewhere): UI asks "Deliver anyway, or reroute these items?"
- **Closed or deleted:** the stop is flagged, and its items return to the pool.

### 3.5 Idempotency for retries

Every mutating call sends an `Idempotency-Key` header. The Lambda stores the key and its response (TTL 24 hours). A retry returns the stored response instead of claiming twice.

### 3.6 Audit trail

Every state change writes an event item with actor, action, before, and after. Judges can inspect it, and disputes ("I was sure I claimed that") are answerable.

---

## 4. Data Model (single DynamoDB table)

Table: `BlanketRun`. Keys: `PK`, `SK`. GSI1 (`GSI1PK`, `GSI1SK`) for status and urgency lookups.

| Entity | PK | SK | Key attributes |
|---|---|---|---|
| Collection point | `POINT#<pointId>` | `META` | name, lat, lng, hours, `availableCount` |
| Bundle | `POINT#<pointId>` | `BUNDLE#<bundleId>` | category, size, condition, qty, `status`, `version`, `claimedBy`, `leaseExpiresAt` |
| Shelter | `SHELTER#<shelterId>` | `META` | name, lat, lng, contact, hours |
| Shelter need | `SHELTER#<shelterId>` | `NEED#<category>#<size>` | `openQty`, `urgency`, `version`, `updatedAt` |
| Volunteer | `VOL#<userId>` | `META` | display name, active route ID |
| Claim | `VOL#<userId>` | `CLAIM#<bundleId>` | pointId, `status`, `leaseExpiresAt`, `createdAt` |
| Route | `ROUTE#<routeId>` | `META` | volunteerId, ordered stops, need-version snapshot |
| Event | `EVENT#<entityId>` | `<timestamp>#<action>` | actor, before, after |
| Idempotency | `IDEM#<key>` | `RESULT` | response body, TTL |

**GSI1 access patterns**
- `GSI1PK = STATUS#AVAILABLE`, `GSI1SK = <pointId>#<category>#<size>`: available stock by point.
- `GSI1PK = SHELTER_OPEN`, `GSI1SK = <urgency>#<shelterId>`: open needs by urgency.

---

## 5. API

Cognito JWT on every route except the two public reads.

| Method | Path | Handler | Notes |
|---|---|---|---|
| GET | `/points` | `listPoints` | Public |
| GET | `/points/{id}/bundles` | `listBundles` | Filters: category, size |
| GET | `/needs` | `listNeeds` | Public, sorted by urgency |
| POST | `/bundles/{id}/claim` | `claimBundle` | Conditional write, needs `Idempotency-Key` |
| POST | `/claims/{bundleId}/release` | `releaseClaim` | Owner only |
| POST | `/claims/{bundleId}/extend` | `extendLease` | Owner only |
| POST | `/routes` | `createRoute` | Snapshots need versions |
| POST | `/routes/{id}/stops/{stopId}/deliver` | `deliverStop` | Version check, transactional |
| GET | `/me/route` | `getMyRoute` | Active route with live stop status |
| Scheduled | EventBridge, every 5 min | `expireLeases` | Releases expired claims |

Lambda conventions: one handler per route, shared `lib/dynamo.ts` for transaction builders, structured JSON logs with `requestId` and `bundleId`, all work in single-digit DynamoDB calls.

---

## 6. Frontend

**Screens**
1. **Home:** collection points with available counts, shelters with open needs, map or list toggle.
2. **Point detail:** bundles grouped by category and size, status badge, Claim button.
3. **Shelter detail:** needs with quantities, urgency, last-updated time.
4. **My route:** ordered stops, status per stop, warnings for changed needs or lost bundles.
5. **Coordinator view (stretch):** totals by category, unclaimed bundles older than 48 hours, event log.

**Under contention**
- Optimistic UI on claim, rolled back on `409`, with a toast naming the winner's state.
- Poll `/points/{id}/bundles` every 15 seconds.

**Auth:** Amplify Auth with email sign-in. New users join `volunteer`. Coordinators are added to `coordinator` by an admin.

---

## 7. Repository Layout

```
blanket-run/
├── README.md
├── amplify/                      # Amplify Gen 2 backend
│   ├── auth/resource.ts          # Cognito, groups
│   ├── data/resource.ts          # optional: AppSync schema, if used for reads
│   ├── functions/
│   │   ├── claim-bundle/handler.ts
│   │   ├── release-claim/handler.ts
│   │   ├── extend-lease/handler.ts
│   │   ├── deliver-stop/handler.ts
│   │   ├── create-route/handler.ts
│   │   ├── list-points/handler.ts
│   │   ├── expire-leases/handler.ts
│   │   └── lib/
│   │       ├── dynamo.ts         # table client, transaction helpers
│   │       ├── idempotency.ts
│   │       └── errors.ts
│   └── backend.ts                # wires functions, DynamoDB table, HTTP API, EventBridge
├── apps/
│   └── web/                      # React + Vite SPA
│       └── src/
│           ├── screens/
│           ├── components/
│           └── api/client.ts     # typed API client
├── seed/
│   └── seed.ts                   # sample points, bundles, shelters, needs
├── tests/
│   ├── unit/                     # lease math, version checks, state transitions
│   └── concurrency/
│       └── race.test.ts          # 50 parallel claims against the deployed API
└── docs/
    ├── architecture.png          # one-page diagram for judges
    └── demo-script.md
```

---

## 8. Prerequisites

- **Accounts:** an AWS account on the Free Tier (new accounts come with up to $200 in credits), a GitHub account, a WeMakeDevs account, and an AWS Builder Center profile with student enrollment verified.
- **Tools:** Node.js 20 or newer, npm, Git, the AWS CLI configured with your credentials, and a code editor.
- **AI coding tools (optional):** any you use must be listed in your writeup.

**Set a budget alert before you deploy anything.** In the AWS console, open Billing, create a monthly budget (for example $20) with email alerts at 50% and 90%. This protects your credits.

---

## 9. Build and Deploy: Step by Step

The steps are in the order you will do them over the four days. Each step ends with a check so you know it worked before you move on.

### Step 0: Configure AWS locally (before the clock starts)

You can do this now, because it's setup and not project code.

```bash
aws configure
# Enter your access key, secret key, region (e.g., ap-south-1 for Mumbai), output json

aws sts get-caller-identity
```

**Check:** `get-caller-identity` prints your account ID.

Pick one region and use it everywhere. Mumbai (`ap-south-1`) is the closest to India.

### Step 1: Start the repo when the hackathon opens (Clock Start)

This is the only moment the repository should be created. Do not create it or commit any project code before the hackathon opens.

```bash
mkdir blanket-run && cd blanket-run
git init -b main
```

Create a public repository on GitHub named `blanket-run` and connect it:

```bash
git remote add origin https://github.com/<your-username>/blanket-run.git
```

Copy this README into the new repo and make the first commit.

```bash
git add README.md
git commit -m "Project start: Blanket Run (Winter Hacks)"
git push -u origin main
```

**Check:** GitHub shows the first commit with a timestamp inside the event window. If you were already working on this project before the clock started, make a fresh repo instead, because the rules say pre-start code does not count.

### Step 2: Scaffold the Amplify backend and frontend

```bash
npm create amplify@latest -- --yes   # creates amplify/ with the Gen 2 project layout
```

Create the frontend next to it:

```bash
npm create vite@latest apps/web -- --template react-ts
cd apps/web && npm install && cd ../..
```

Install the backend dependencies in the root:

```bash
npm install aws-amplify @aws-amplify/ui-react
npm install -D @aws-amplify/backend @aws-amplify/backend-cli aws-cdk-lib constructs
```

**Check:** `npx ampx --help` runs. The `apps/web` project starts with `npm run dev`.

### Step 3: Define auth

Create `amplify/auth/resource.ts`:

```ts
import { defineAuth } from '@aws-amplify/backend';

export const auth = defineAuth({
  loginWith: { email: true },
  groups: ['volunteer', 'coordinator'],
});
```

### Step 4: Define the DynamoDB table and the API

In `amplify/backend.ts`, define the table, the Lambda functions, and an HTTP API. Use the CDK constructs that `backend.ts` exposes.

Outline of `amplify/backend.ts`:

```ts
import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import { auth } from './auth/resource';
import { claimBundle } from './functions/claim-bundle/resource';
// ...import the other function resources

const backend = defineBackend({ auth, claimBundle /* , ... */ });

const apiStack = backend.createStack('api');

const table = new dynamodb.Table(apiStack, 'BlanketRunTable', {
  partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
  sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
  billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
  timeToLiveAttribute: 'ttl',
});

table.addGlobalSecondaryIndex({
  indexName: 'GSI1',
  partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
  sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
});

// Grant each function read/write on the table and pass TABLE_NAME in its environment.
// Create an HTTP API, add a route per handler, and attach the Cognito JWT authorizer.
// Add an EventBridge rule (rate 5 minutes) that targets expireLeases.
```

> **Verify against the current Amplify Gen 2 docs.** The exact helper names change between releases. The pattern is: define the table and API with CDK inside `backend.createStack`, pass the table name to each function as an environment variable, and grant access with `table.grantReadWriteData(fn)`.

**Check:** `npx ampx sandbox` (Step 6) provisions the stack without errors.

### Step 5: Write the claim handler

Create `amplify/functions/claim-bundle/handler.ts`. This is the most important file in the project.

```ts
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.TABLE_NAME!;
const LEASE_MINUTES = 45;

export const handler = async (event: any) => {
  const userId = event.requestContext.authorizer.jwt.claims.sub as string;
  const bundleId = event.pathParameters.id as string;
  const pointId = event.queryStringParameters?.pointId as string;
  const expectedVersion = Number(event.queryStringParameters?.version ?? 0);
  const leaseExpiresAt = new Date(Date.now() + LEASE_MINUTES * 60_000).toISOString();

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `POINT#${pointId}`, SK: `BUNDLE#${bundleId}` },
      ConditionExpression: '#status = :available AND #version = :expected',
      UpdateExpression: 'SET #status = :claimed, claimedBy = :vol, leaseExpiresAt = :lease, #version = #version + :one',
      ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
      ExpressionAttributeValues: {
        ':available': 'AVAILABLE', ':claimed': 'CLAIMED', ':vol': userId,
        ':lease': leaseExpiresAt, ':expected': expectedVersion, ':one': 1,
      },
    }));
    // A full version wraps this in TransactWriteItems with the point counter
    // and the claim item (see lib/dynamo.ts). Start with the bundle update
    // to prove the race is handled, then add the transaction.
    return { statusCode: 200, body: JSON.stringify({ bundleId, leaseExpiresAt }) };
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) {
      return { statusCode: 409, body: JSON.stringify({ error: 'Just taken' }) };
    }
    throw err;
  }
};
```

Add the transaction in `lib/dynamo.ts` next: one `TransactWriteItems` call that updates the bundle, decrements `availableCount` on the point with `availableCount >= :n`, and writes the claim item. Also write an `EVENT#` item in the same transaction.

**Check:** the handler compiles and returns `409` on a second claim of the same bundle.

### Step 6: Start the sandbox

```bash
npx ampx sandbox
```

Keep this terminal open. It deploys your backend to a personal sandbox and redeploys when files change. Note the outputs it prints: the API URL, the user pool ID, and the client ID. Save them in a `.env` file in `apps/web`:

```
VITE_API_URL=<api url from sandbox output>
VITE_USER_POOL_ID=<from output>
VITE_USER_POOL_CLIENT_ID=<from output>
```

**Check:** `curl <api url>/points` returns JSON (an empty list is fine).

### Step 7: Seed data

```bash
npx tsx seed/seed.ts --table <TABLE_NAME from the sandbox outputs>
```

The seed script creates 3 collection points, 20 bundles, 4 shelters, and 8 needs.

**Check:** `GET /points` returns the three points, and `GET /needs` returns eight needs.

### Step 8: Build the frontend screens

Start with the read path. Build the Home screen and the Point detail screen, then the Shelter detail screen. Get them rendering from the sandbox API before writing any mutation UI.

```bash
cd apps/web && npm run dev
```

**Check:** the seeded points and needs show on the Home screen in the browser.

### Step 9: Concurrency test (the proof point)

Create `tests/concurrency/race.test.ts`. It fires 50 parallel claims at one bundle and asserts exactly one `200`, 49 `409`s, and one claim item in the table.

```bash
API_URL=<api url> POINT_ID=<point> BUNDLE_ID=<bundle> npx tsx tests/concurrency/race.test.ts
```

**Check:** output shows `200: 1, 409: 49`. Do not move to the route features until this passes. Save the output in `docs/concurrency-results.txt` for the writeup.

### Step 10: Routes and deliveries

Add `create-route` and `deliver-stop`. The route handler snapshots need versions. The deliver handler checks the version and returns a warning payload when it changed. Build the My route screen to show status and warnings.

**Check:** change a need with the seed script, then mark a stop delivered in the UI, and confirm the warning shows.

### Step 11: Lease expiry

Add `expire-leases` and the EventBridge rule in `backend.ts`. For the demo, set `LEASE_MINUTES` to 1 with an environment variable.

**Check:** claim a bundle, wait for the lease to pass, and confirm the bundle returns to `AVAILABLE`.

### Step 12: Auth and polish

Add sign-in with Amplify Auth's `Authenticator` component. Protect claim and route screens. Add empty and loading states and a conflict toast. Check the layout at phone width.

### Step 13: Deploy to Amplify Hosting

Your backend is deployed by the sandbox for development. For the public, judge-facing version, deploy both backend and frontend through the Amplify console.

1. Push your work to `main` on GitHub.
2. In the AWS console, open **AWS Amplify → Create new app → GitHub**, authorize GitHub, and select the `blanket-run` repository and the `main` branch.
3. Amplify detects the Gen 2 backend in `amplify/` and builds it. Wait for the build to finish.
4. Set the frontend's environment variables in the Amplify console (`VITE_API_URL`, `VITE_USER_POOL_ID`, `VITE_USER_POOL_CLIENT_ID`) from the deployed backend's outputs.
5. Redeploy the branch after setting the variables.
6. Open the Amplify URL in a private browser window.

**Check:** the public URL loads, you can sign in, claim a bundle, and see the 409 on a second claim.

**Judges need access.** Create a test volunteer account in the Cognito user pool and put its email and password in the writeup. Or add a "Try as guest" path that uses a read-only demo account. Judges can't use the app if they can't sign in.

### Step 14: Record the demo video (under 3 minutes)

Follow `docs/demo-script.md`:

1. **0:00 to 0:20:** the problem in one sentence and the live URL.
2. **0:20 to 1:00:** show the Home screen with stock and needs, both fed by DynamoDB.
3. **1:00 to 1:40:** two browser windows claim the same bundle. One wins, one sees "Just taken." Show the event log item.
4. **1:40 to 2:20:** build a route, change a need, and show the warning. Show the AWS console briefly (Lambda and DynamoDB) to prove the AWS use.
5. **2:20 to 2:50:** the concurrency test output and what it proves.

Upload to YouTube, set it to **public** or **unlisted**, and open the link in a signed-out browser before you submit.

### Step 15: Write the submission

The writeup covers the problem, the build, and where AWS fits. Include:
- The problem: who suffers and why (collection points, shelters, volunteers).
- The build: the architecture, the conditional-write claim, the transactions, the leases, and the versioned needs.
- Where AWS fits: Amplify Hosting, Amplify Auth, Lambda, API Gateway, DynamoDB, and EventBridge, with the role each one plays.
- The concurrency results from Step 9.
- AI tools used, by name.
- Test account details for judges.
- Running cost estimate (expected to stay within the free credits).

### Step 16: Submit

1. Open the hackathon's submission form on the Winter Hacks page and submit once for the team, before the deadline shown there.
2. Confirm the three links (repo, video, writeup) open in a signed-out browser.
3. After you submit, the team can't change, so check everything first.

---

## 10. Cleanup and Cost Control

- Delete the sandbox when you stop working: `npx ampx sandbox delete`.
- Keep the Amplify app running through judging, since judges must be able to reach the URL.
- Check **Billing → Bills** each day. The budget alert from Prerequisites should catch surprises.

---

## 11. Four-Day Plan

The hackathon runs December 17 to 20, 2026. The clock starts when the hackathon opens. Confirm the exact start and deadline on the event page.

| Day | Focus | Done when |
|---|---|---|
| Clock start | Step 0 to 2: repo, scaffold, auth | Repo has first commit, sandbox deploys |
| Day 1 | Step 3 to 7: table, claim handler, seed data | `GET /points` returns seeded data |
| Day 2 | Step 8 to 9: read screens, concurrency test | Race test shows `200: 1, 409: 49` |
| Day 3 | Step 10 to 12: routes, leases, auth, polish | Route warning and lease expiry demo work |
| Day 4 | Step 13 to 16: deploy, video, writeup, submit | Public URL works, video uploaded, form submitted before deadline |

**Cut list if you run short:** coordinator view, map view, AppSync subscriptions, route ordering. Keep the claim race, the leases, and the route warning. They are the core of the demo and the judging story.

---

## 12. Testing Strategy

- **Unit:** lease math, version comparison, route stop transitions.
- **Concurrency (most important):** 50 parallel claims on one bundle, exactly one `200`.
- **Counter:** mixed claims and releases in parallel; `availableCount` equals the count of `AVAILABLE` bundles at the end.
- **Idempotency:** the same claim twice with one key returns the same response and creates one claim.
- **Stale need:** change a need's version after route creation; `deliverStop` returns the warning.

Run concurrency tests against the real DynamoDB table in the sandbox, not a mock.

---

## 13. Security and Privacy

- Shelter contact details are visible only to signed-in volunteers.
- Volunteers see their own claims. Coordinators see all.
- Lambda roles are scoped to the one table and the actions they need.
- Inputs are validated at each handler: categories and sizes are enums, quantities are positive integers with a cap per bundle.
- No donor personal data is stored. Collection point names are the only location detail kept.
- Claim endpoints are rate-limited per user through the API's throttling settings.

---

## 14. Open Questions

- Which collection points and shelters are used in the demo? Real partners if permitted, otherwise clearly marked seed data.
- Default lease length: 45 minutes, configurable per point.
- Should coordinators be able to force-release a claim? Proposed: yes, with a reason field.
- Sizes: standardized enum (adult S/M/L/XL, child sizes) with an "other" fallback.

---

## 15. Team Split

| Role | Owns |
|---|---|
| Backend | Lambda handlers, DynamoDB transactions, idempotency, concurrency test |
| Frontend | Screens, optimistic UI, conflict handling, Amplify Auth |
| Platform | Amplify backend, auth, deploy, seed data, budget alerts |
| Demo and writeup | Video, writeup, submission checklist, judge test account |

---

## License

To be decided by the team before submission. The rules say you keep the rights to what you build, and that WeMakeDevs and AWS may show your project and name your team.