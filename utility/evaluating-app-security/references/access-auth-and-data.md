# Access Control, Auth, Data Exposure, and Signature Verification

## Contents

- [1. Broken Access Control](#1-broken-access-control)
- [2. Leaking Private Data to the Client](#2-leaking-private-data-to-the-client)
- [3. Overly Trusting the Client](#3-overly-trusting-the-client)
- [4. Unverified Cryptographic Signatures](#4-unverified-cryptographic-signatures)

---

## 1. Broken Access Control

Access control breaks when an application checks authentication (who the user is) but fails to enforce authorisation (what the user is allowed to read, modify, or delete).

### 1.1 Insecure Direct Object Reference (IDOR) and Predictable IDs

**How the attack works:**
A signed-in user accesses `/invoices/105`. The user changes the URL or request parameter to `/invoices/104` and reads or deletes another user's record. Sequential integer IDs make enumeration trivial and also leak business metrics (such as total customer or invoice count).

**What to look for:**

- Queries filtering only by resource ID (`WHERE id = req.params.id`) on read, update, or delete endpoints without checking `ownerId`, `tenantId`, or team membership.
- Route handlers that call `requireAuth()` but never verify resource ownership or role permissions.
- Sequential auto-incrementing integer IDs exposed directly in URLs or API responses for private resources.

**Vulnerable vs fixed pattern:**

```ts
// VULNERABLE: Checks authentication, not ownership
const invoice = await db.invoice.findUnique({ where: { id: req.params.id } });
await db.invoice.delete({ where: { id: req.params.id } });

// FIXED: Scope query directly to the authenticated owner or tenant
const invoice = await db.invoice.findFirst({
  where: { id: req.params.id, userId: session.user.id },
});
if (!invoice) return res.status(404).end();

const deleted = await db.invoice.deleteMany({
  where: { id: req.params.id, userId: session.user.id },
});
if (deleted.count === 0) return res.status(404).end();
```

**Defence-in-depth note:** Use unguessable identifiers (UUIDv4, ULID, or CUID) for externally exposed resource IDs to block sequential scraping. Unguessable IDs do NOT replace ownership checks.

**Potential side-effects of fixing:**

- Legitimate shared resources (team workspaces, admin support views, delegated access) break if queries hardcode `userId === ownerId` instead of checking a shared permission or role table.
- Returning `404` instead of `403` prevents resource-existence enumeration, but may require updating frontend error handlers or automated tests expecting `403`.
- Switching from integer IDs to UUIDs breaks existing bookmarks, external integrations, and API clients expecting numeric types.

### 1.2 Missing Database Row-Level Security (RLS)

**How the attack works:**
Applications using client-facing database gateways (such as Supabase or PostgREST) expose a public anonymous key in the browser. If a table lacks Row-Level Security (RLS) or has overly broad policies, any unauthenticated caller can run `SELECT * FROM profiles` (or `UPDATE`/`DELETE`) using the public key and dump the entire table.

**What to look for:**

- Supabase/Postgres migrations creating tables in the `public` schema without `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`.
- RLS enabled with no restrictive `SELECT`, `INSERT`, `UPDATE`, or `DELETE` policies, or policies using `USING (true)` on private tables.
- Admin/service-role keys (`SUPABASE_SERVICE_ROLE_KEY`) imported into client bundles or exposed via `NEXT_PUBLIC_*` / `VITE_*` env vars, bypassing RLS entirely.

**Fixed pattern (PostgreSQL / Supabase):**

```sql
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view only their own profile"
ON public.profiles
FOR SELECT
USING (auth.uid() = id);

CREATE POLICY "Users can update only their own profile"
ON public.profiles
FOR UPDATE
USING (auth.uid() = id)
WITH CHECK (auth.uid() = id);
```

**Potential side-effects of fixing:**

- Enabling RLS immediately denies all queries (default-deny) for any role without a matching policy, which can break background jobs, public profile pages, or server routes that rely on the anon key instead of an authenticated context.
- Complex `JOIN` or subquery policies in RLS can slow down high-volume queries unless indexed properly.

### 1.3 Vertical Privilege Escalation

**How the attack works:**
Admin endpoints or mutations rely only on hiding UI buttons in the frontend instead of enforcing role/permission checks on the server. A standard user sends a direct HTTP request to `/api/admin/users` or invokes a server action directly.

**What to look for:**

- Admin routes, server actions, or GraphQL mutations lacking server-side role/permission verification.
- Middleware exclusions (e.g., Next.js `matcher` patterns) accidentally skipping `/api/admin/*` or newly added routes.

---

## 2. Leaking Private Data to the Client

### 2.1 Excessive Data Exposure (Over-Fetching and Unsafe Serialisation)

**How the attack works:**
The backend loads a full database record (e.g., `SELECT *` or ORM `findUnique` with no `select` clause) and passes the whole object to an API response or frontend template/component props. Even if the UI only renders `user.name`, the HTTP payload or React Server Component (RSC) serialised flight data contains `passwordHash`, `resetToken`, `mfaSecret`, `stripeCustomerId`, or internal admin flags. Anyone opening browser DevTools or inspecting the network tab can read them.

**What to look for:**

- `SELECT *` or ORM calls (`findUnique`, `findMany`, `findFirst`) returned directly via `res.json(user)` or passed straight into Client Components (`<ProfileCard user={user} />`).
- Sensitive fields stored on the same table (`users`) without explicit column projection or DTO mapping.
- Error handlers returning raw database errors, stack traces, or full request/session objects in production responses.

**Vulnerable vs fixed pattern:**

```ts
// VULNERABLE: Fetches and sends every column, including passwordHash and resetToken
const user = await db.user.findUnique({ where: { id: session.user.id } });
return res.json(user);

// FIXED: Explicitly select only the columns required by the client
const user = await db.user.findUnique({
  where: { id: session.user.id },
  select: { id: true, name: true, email: true, avatarUrl: true },
});
return res.json(user);
```

**Potential side-effects of fixing:**

- Existing frontend components, mobile clients, or third-party consumers that silently read unannounced fields will break if those fields are stripped without auditing callers.
- Maintaining explicit `select` projections requires updating DTOs/queries whenever a legitimate new field is added to the UI.

---

## 3. Overly Trusting the Client

Never trust structure, fields, or calculations supplied by the client. The browser is attacker-controlled.

### 3.1 Mass Assignment (Over-Posting)

**How the attack works:**
A profile-update endpoint accepts `req.body` and passes it straight into an ORM `update` or `create` call. The UI only sends `{ name: "Alice" }`, but an attacker modifies the request to `{ name: "Alice", role: "admin", credits: 10000 }` and overwrites privileged columns.

**What to look for:**

- `db.user.update({ where: { id }, data: req.body })` or `Object.assign(entity, req.body)`.
- Validation schemas that use `.passthrough()` or skip validation before spreading input into database writes.
- Shared update endpoints where admin users and standard users can modify different fields, without enforcing field-level authorisation per role.

**Vulnerable vs fixed pattern:**

```ts
import { z } from "zod";

// VULNERABLE: Client controls every column in the table
await db.user.update({ where: { id: session.user.id }, data: req.body });

// FIXED: Explicit allowlist schema (strip unknown keys by default)
const UpdateProfileSchema = z.object({
  name: z.string().min(1).max(100),
  avatarUrl: z.string().url().optional(),
});

const parsed = UpdateProfileSchema.safeParse(req.body);
if (!parsed.success) return res.status(400).json({ error: "Invalid input" });

await db.user.update({
  where: { id: session.user.id },
  data: {
    name: parsed.data.name,
    avatarUrl: parsed.data.avatarUrl,
  },
});
```

For role-dependent fields, select different allowlist schemas per verified role (for example, `AdminUpdateUserSchema` vs `UserUpdateSelfSchema`).

**Potential side-effects of fixing:**

- Legitimate API clients sending extra undocumented fields will have those fields silently ignored (with `.strip()`) or rejected with `400` (with `.strict()`). Verify all active clients before enforcing `.strict()`.

### 3.2 Client-Side Price, Quantity, and Business Logic Tampering

**How the attack works:**

- **Price tampering:** Client sends `{ productId: "jacket", price: 1, quantity: 1 }`. Server multiplies `price * quantity` and charges $1 instead of $250.
- **Negative quantity tampering:** Server looks up prices safely, but client sends `[{ productId: "jacket", quantity: 1 }, { productId: "socks", quantity: -20 }]`. Server computes `250 + (12 * -20) = $10`.
- **Edge-value tampering:** Client sends fractional quantities (`0.001`), `0`, `NaN`, `Infinity`, duplicate promo codes, or client-computed totals/discounts.

**What to look for:**

- Checkout, cart, billing, or credit-transfer endpoints reading `price`, `amount`, `total`, `discount`, or `currency` from the client payload.
- Quantities lacking strict positive integer validation (`Number.isInteger(q) && q >= 1 && q <= MAX_QTY`).
- Final order total not asserted to be positive/non-negative after discounts.

**Fixed pattern:**

```ts
const LineItemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(100),
});

// Always look up authoritative prices on the server
let totalCents = 0;
for (const item of parsedItems) {
  const product = await db.product.findUnique({ where: { id: item.productId } });
  if (!product) return res.status(400).json({ error: "Unknown product" });
  totalCents += product.priceCents * item.quantity;
}
```

**Potential side-effects of fixing:**

- Checkout flows with dynamic discounts, bundle pricing, or custom quotes must move that calculation logic server-side; client-side totals become display-only estimates and may briefly differ if catalogue prices change mid-session.
- Strict max-quantity caps can block legitimate bulk/B2B orders unless sized appropriately.

---

## 4. Unverified Cryptographic Signatures

### 4.1 Unverified Webhooks

**How the attack works:**
A payment or SaaS provider (such as Stripe, GitHub, or Twilio) sends webhooks to `/api/webhooks/stripe`. If the endpoint trusts the JSON payload without verifying the cryptographic signature header, an attacker who guesses or discovers the URL sends a forged `checkout.session.completed` POST request and upgrades their account to a paid plan for free.

**What to look for:**

- Webhook routes parsing `req.body` directly and mutating billing/user state without signature verification.
- Middleware parsing the body into JSON before signature verification (Stripe and most HMAC verifiers require the exact **raw request body bytes**).
- Missing replay protection (ignoring timestamp tolerance) or missing idempotency checks (processing the same `event.id` twice).

**Fixed pattern (Stripe example):**

```ts
// Ensure raw body buffer is preserved for this route
const signature = req.headers["stripe-signature"];
if (!signature || typeof signature !== "string") {
  return res.status(400).end();
}

let event: Stripe.Event;
try {
  event = stripe.webhooks.constructEvent(
    rawBody,
    signature,
    process.env.STRIPE_WEBHOOK_SECRET!
  );
} catch {
  return res.status(400).send("Invalid signature");
}

// Check event.id idempotency before granting entitlements
```

**Potential side-effects of fixing:**

- Local development and integration tests that send unsigned mock POST requests to the webhook endpoint will start failing with `400` until updated to use the provider CLI (e.g., `stripe listen`) or valid test signatures.
- Body-parser middleware changes (preserving raw body on the webhook route) can break other routes if applied globally rather than scoped to the webhook path.

### 4.2 Unverified or Weakly Verified JWTs

**How the attack works:**
JWT payloads are base64url-encoded, not encrypted. If the server calls `jwt.decode(token)` instead of `jwt.verify(token, key, options)`, an attacker edits the payload locally (`"role": "admin"`) and sends it back. The server trusts the forged claims.

**What to look for:**

- `jwt.decode()` used for authentication or authorisation decisions.
- `jwt.verify()` called without pinning allowed `algorithms` (risking `alg: "none"` or RS256-to-HS256 algorithm confusion where an attacker signs an HS256 token using the server's public RSA key).
- Ignoring `exp`, `nbf`, `iss`, or `aud` claims.
- Weak or hardcoded signing secrets (`"secret"`, `"dev-key"`), or fallback secrets (`process.env.JWT_SECRET || "default"`).

**Fixed pattern:**

```ts
// Pin algorithm, issuer, and audience; require non-empty secret at startup
const payload = jwt.verify(token, JWT_SECRET, {
  algorithms: ["HS256"],
  issuer: "https://auth.example.com",
  audience: "https://api.example.com",
});
```

**Potential side-effects of fixing:**

- Existing forged, expired, or legacy tokens signed with a different algorithm or missing `iss`/`aud` claims will immediately fail verification, forcing affected users to sign in again.
- Removing fallback default secrets causes startup failure in environments where the environment variable was never configured.
