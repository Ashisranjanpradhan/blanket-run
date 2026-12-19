# Blanket Run — Authentication, Verification & RBAC Setup

## 1. Roles (RBAC)
Blanket Run uses three Amazon Cognito user pool groups:

| Role / Group | How Assigned | Permissions |
|---|---|---|
| **`volunteer`** | **Auto-assigned** on signup via `postConfirmation` trigger | Public reads, volunteer shelter contact details, claim/release/extend **own** bundles, create/deliver **own** routes, view **own** audit events |
| **`coordinator`** | Assigned by an admin in AWS Cognito Console | All volunteer permissions + **global** audit trail, view `claimedBy` on bundles, **force-release** stranded claims (logged as `FORCE_RELEASE`) |
| **`admin`** | Assigned by an admin in AWS Cognito Console | Full `coordinator` + administrative access |

> **Security invariant:** Self-signup (email or Google) can **never** grant `coordinator` or `admin`. The `postConfirmation` Lambda only holds `cognito-idp:AdminAddUserToGroup` (least privilege) and always assigns `volunteer`.

To promote a user to `admin` or `coordinator`:
1. Open **AWS Cognito → User Pools → Blanket Run pool → Users → select user → Group memberships**.
2. Add the user to `coordinator` or `admin` (they must sign out & sign back in to refresh their JWT).

---

## 2. Free Email Verification (Built-In, Zero Cost)
- `amplify/auth/resource.ts` sets `verificationEmailStyle: 'CODE'`.
- Cognito's built-in default email sender sends **free 6-digit OTP verification codes** (up to 50 emails/day free — no Amazon SES setup needed).
- Users cannot obtain a JWT until they confirm their email code.

---

## 3. Optional Google Sign-In (Free OAuth 2.0)
Google OAuth is **off by default** so `npx ampx sandbox` succeeds before you create Google credentials. To enable it:

1. In [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services → Credentials → Create Credentials → OAuth client ID** (Web application).
   - Authorized JavaScript origins:
     - `http://localhost:5173`
     - `https://main.<your-amplify-app>.amplifyapp.com`
   - Authorized redirect URIs:
     - `https://<your-cognito-domain>.auth.<region>.amazoncognito.com/oauth2/idpresponse`
2. Store the credentials securely as Amplify secrets (never commit them):
   ```bash
   npx ampx sandbox secret set GOOGLE_CLIENT_ID
   npx ampx sandbox secret set GOOGLE_CLIENT_SECRET
   ```
   *(In Amplify Hosting Console, add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` under **Secrets**.)*
3. Set environment variables:
   - Backend build / sandbox:
     ```bash
     ENABLE_GOOGLE_AUTH=true
     OAUTH_CALLBACK_URLS=http://localhost:5173/,https://main.<your-app>.amplifyapp.com/
     OAUTH_LOGOUT_URLS=http://localhost:5173/,https://main.<your-app>.amplifyapp.com/
     ```
   - Frontend (`apps/web/.env` or Amplify Hosting env vars):
     ```bash
     VITE_ENABLE_GOOGLE_AUTH=true
     VITE_OAUTH_DOMAIN=<your-cognito-domain>.auth.<region>.amazoncognito.com
     VITE_OAUTH_REDIRECT_URL=https://main.<your-app>.amplifyapp.com/
     ```
4. For production CORS tightening, also set `ALLOWED_ORIGIN=https://main.<your-app>.amplifyapp.com` in the Amplify backend environment.
