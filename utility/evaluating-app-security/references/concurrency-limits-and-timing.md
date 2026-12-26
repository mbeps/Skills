# Rate Limits, Race Conditions, ReDoS, and Timing Attacks

## Contents

- [12. Missing Rate Limits](#12-missing-rate-limits)
- [13. Race Conditions (TOCTOU)](#13-race-conditions-toctou)
- [14. ReDoS (Regular Expression Denial of Service)](#14-redos-regular-expression-denial-of-service)
- [15. Timing-Based Attacks](#15-timing-based-attacks)

---

## 12. Missing Rate Limits

### 12.1 Distributed Brute-Force on Auth and OTPs

**How the attack works:**
An application rate limits login or one-time password (OTP) verification by IP address only. An attacker with a botnet or proxy pool (thousands of rotating IPs) sends parallel requests across all possible 5- or 6-digit OTPs (`00000` to `99999`) or credential-stuffing lists. Because each IP stays below the per-IP threshold, the rate limiter never triggers and the attacker compromises the account.

**What to look for:**

- Login, password reset, MFA, or OTP verification endpoints with no rate limiting or with IP-only rate limiting.
- OTPs without a strict per-code or per-account attempt counter (e.g., allowing unlimited guesses until TTL expiry).
- Long OTP expiry windows or short numeric codes (4-5 digits) without invalidation after failed attempts.
- Trusting spoofable `X-Forwarded-For` headers directly without configuring trusted proxy hops.

**Fixed pattern:**

- Enforce **compound rate limits**: cap attempts by **target account/identifier** (`userId`, `email`, or `phone`) AND by client IP.
- Invalidate an OTP immediately after a small number of failed attempts (typically 5 attempts) and enforce a short TTL (5-10 minutes).
- Apply exponential backoff or temporary lockout on repeated failed credential checks.

**Potential side-effects of fixing:**

- Strict per-account lockouts allow an attacker to intentionally lock out a known victim (denial-of-service against that user). Mitigate by invalidating only the active OTP (requiring a fresh code) or adding step-up CAPTCHA rather than permanently freezing accounts.
- Aggressive per-IP limits block legitimate users sharing corporate NATs, university Wi-Fi, or mobile carrier CGNAT.

### 12.2 Financial and Cost-Exhaustion Abuse (SMS, Email, AI/LLM)

**How the attack works:**
Public or weakly protected endpoints trigger paid third-party services such as SMS delivery (Twilio/Vonage), transactional email, or LLM inference APIs. An attacker automates tens of thousands of requests (SMS pumping / toll fraud or prompt flooding), generating tens of thousands of dollars in bills within minutes.

**What to look for:**

- Unauthenticated or loosely throttled endpoints that send SMS, emails, or invoke paid AI/LLM APIs.
- Rate limits applied only to IP (bypassed via rotating IPs) without limiting per destination phone number/email, per authenticated user, and globally per tenant/app.
- Missing token limits (`max_tokens`), input size limits, or provider-side hard spend caps.

**Fixed pattern:**

- Apply multi-key rate limits: IP + authenticated `userId` + destination (`phoneNumber` / `email`).
- Require bot mitigation (CAPTCHA / Turnstile) on unauthenticated triggers (such as "Send SMS OTP" or public AI demos).
- Enforce per-user daily/monthly usage quotas, cap LLM input/output tokens, and configure hard billing alerts and spend ceilings with providers.

**Potential side-effects of fixing:**

- Per-destination or global quotas can delay legitimate high-volume bursts (e.g., product launches or password-reset spikes after an incident) if thresholds are set too low.
- CAPTCHA on signup/OTP flows adds friction and can hurt accessibility if non-visual fallbacks are omitted.

---

## 13. Race Conditions (TOCTOU)

**How the attack works:**
Time-of-Check to Time-of-Use (TOCTOU) bugs occur when an application reads state, validates a condition in application memory, and then writes updated state in a separate query. If an attacker sends 10 identical requests simultaneously (using HTTP/2 multiplexing or parallel connections), multiple requests read the same initial balance (e.g., `$100`), all pass the `balance >= 100` check, and all execute the withdrawal or payout before the database reflects the first deduction, resulting in negative balances (`-$900`) or multi-redeemed single-use coupons.

**What to look for:**

- Read-then-check-then-write sequences outside an atomic SQL statement or locked transaction across:
  - Financial withdrawals, transfers, wallet credits, or refunds.
  - Single-use promo codes, gift cards, referrals, or trial grants.
  - Inventory/seat reservations and quota/rate-limit counters.
  - Uniqueness checks done in app code (`if (!await findByEmail) create()`) without a database `UNIQUE` constraint.

**Vulnerable vs fixed pattern:**

```ts
// VULNERABLE: Gap between read/check and update allows parallel double-spend
const account = await db.account.findUnique({ where: { id: accountId } });
if (!account || account.balance < amount) throw new Error("Insufficient funds");
await db.account.update({
  where: { id: accountId },
  data: { balance: account.balance - amount },
});

// FIXED (Option A - Atomic conditional update): Check and mutate in one DB operation
const updated = await db.$executeRaw`
  UPDATE accounts
  SET balance = balance - ${amount}
  WHERE id = ${accountId} AND balance >= ${amount}
`;
if (updated === 0) throw new Error("Insufficient funds");

// FIXED (Option B - Transaction with row lock): For multi-table operations
await db.$transaction(async (tx) => {
  const [account] = await tx.$queryRaw<Account[]>`
    SELECT id, balance FROM accounts WHERE id = ${accountId} FOR UPDATE
  `;
  if (!account || account.balance < amount) throw new Error("Insufficient funds");
  await tx.account.update({
    where: { id: accountId },
    data: { balance: { decrement: amount } },
  });
});
```

Also enforce database-level `CHECK (balance >= 0)` and `UNIQUE` constraints plus idempotency keys for external payouts.

**Potential side-effects of fixing:**

- Row locks (`FOR UPDATE`) and `SERIALIZABLE` transactions can increase lock contention, tail latency, or deadlock errors under high concurrency on hot rows (such as a single platform treasury account); callers must implement retry logic on serialisation failures and keep transactions short (never call external HTTP APIs while holding a DB lock).
- Database `CHECK` constraints can fail if legitimate overdrafts or negative adjustments are later needed.

---

## 14. ReDoS (Regular Expression Denial of Service)

**How the attack works:**
Backtracking regex engines (JavaScript `RegExp`, Python `re`, Java `java.util.regex`, PCRE) can take exponential time O(2^n) on crafted inputs when a regex contains nested quantifiers (e.g., `(a+)+$`), overlapping alternations (`(a|aa)+`), or unbounded backtracking lookarounds. In single-threaded runtimes like Node.js, one long crafted string (e.g., in a signup `name`, `email`, or URL validator) freezes the entire event loop for seconds or minutes, timing out all other users.

**What to look for:**

- Regexes applied to user input without a prior maximum length cap.
- Patterns with nested quantifiers (`([a-zA-Z0-9]+)*`, `(a+)+`, `(\s+\S+)+`), multiple adjacent greedy wildcards (`.*.*`), or complex hand-rolled email/URL/Markdown regexes.
- User-supplied regex patterns passed directly to `new RegExp(userInput)`.

**Fixed pattern:**

1. Enforce a strict input length limit **before** running any regex (e.g., `if (name.length > 50) return res.status(400).end()`).
2. Rewrite regexes to avoid nested/overlapping quantifiers so matching runs in linear time.
3. For complex formats or untrusted patterns, use dedicated parsers (`new URL(...)`) or a linear-time regex engine (such as `re2`).

**Potential side-effects of fixing:**

- Adding length caps can reject legitimate long names, international addresses, or valid long emails (RFC 5321 allows up to 254 characters) if the limit is chosen too aggressively.
- Switching to `re2` drops support for backreferences and lookarounds, requiring incompatible regexes to be rewritten.

---

## 15. Timing-Based Attacks

### 15.1 Account Enumeration via Response Timing

**How the attack works:**
On login (or password reset), the server looks up the user by email. If no user is found, it returns `401 Invalid credentials` immediately (~3 ms). If the user exists, it runs `bcrypt.compare` / `argon2.verify` (~80-200 ms) before returning `401`. Even though the error message is identical, an attacker measures response times to enumerate registered accounts for targeted phishing or credential stuffing.

**What to look for:**

- Login handlers that `return` early when `user === null` without performing a constant-cost dummy password verification.
- Distinct HTTP status codes or error strings ("User not found" vs "Incorrect password") alongside timing differences.

**Fixed pattern:**

```ts
// Generate a valid dummy hash once at startup using the exact same cost factor as real passwords
// Never hardcode a fake placeholder string: invalid bcrypt strings return immediately without work
const DUMMY_PASSWORD_HASH = await bcrypt.hash("dummy-password-for-timing", BCRYPT_ROUNDS);

const user = await db.user.findUnique({ where: { email } });
const hashToCompare = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
const passwordMatches = await bcrypt.compare(password, hashToCompare);

if (!user || !passwordMatches) {
  return res.status(401).json({ error: "Invalid email or password" });
}
```

**Potential side-effects of fixing:**

- Running bcrypt/Argon2 for nonexistent accounts increases CPU load during high-volume credential-stuffing attacks against random emails. Pair with IP and email rate limiting so attackers cannot turn dummy hashing into a CPU denial-of-service vector.

### 15.2 Non-Constant-Time Secret Comparison

**How the attack works:**
Standard string equality (`===`, `==`) exits on the first mismatched byte. Comparing API keys, HMAC webhook signatures, CSRF tokens, or password-reset tokens with `===` leaks how many leading characters match via measurable timing differences over repeated requests.

**What to look for:**

- `if (req.headers["x-api-key"] === process.env.API_KEY)` or `if (computedSig === receivedSig)` or `token === storedToken`.

**Fixed pattern:**

```ts
import crypto from "node:crypto";

function constantTimeEqual(a: string, b: string): boolean {
  // Hash both values to fixed-length 32-byte digests so length differences do not leak
  const digestA = crypto.createHash("sha256").update(a).digest();
  const digestB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}
```

(In Python, use `hmac.compare_digest(a, b)`.)

**Potential side-effects of fixing:**

- `crypto.timingSafeEqual` throws a `RangeError` if two buffers have different lengths; hashing both inputs to fixed-length digests first prevents unhandled runtime exceptions on malformed attacker inputs.
