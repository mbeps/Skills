# Browser Protections, Caching Private Data, and File Uploads

## Contents

- [9. CSRF & CORS Misconfigurations](#9-csrf--cors-misconfigurations)
- [10. Caching Private Data](#10-caching-private-data)
- [11. Malicious File Uploads](#11-malicious-file-uploads)

---

## 9. CSRF & CORS Misconfigurations

### 9.1 Cross-Site Request Forgery (CSRF)

**How the attack works:**
A signed-in user visits a malicious website and clicks a link or submits a hidden form targeting your app. Because browsers automatically attach session cookies on cross-site requests under certain conditions, the target app executes the action (such as changing the victim's email address to the attacker's email so the attacker can trigger a password reset).

Modern browsers default cookies to `SameSite=Lax`, which blocks cookies on cross-site `POST` requests, **but still sends cookies on cross-site top-level `GET` navigations** (e.g., clicking a link to `https://victim.app/account/update-email?email=attacker@evil.com`).

**What to look for:**

- State-changing operations (`update`, `delete`, `logout`, `transfer`, `grant`) exposed via `GET` endpoints.
- Session cookies explicitly set with `SameSite=None` without CSRF token protection, or missing `SameSite=Lax` / `SameSite=Strict`, `Secure`, and `HttpOnly`.
- Cookie-authenticated `POST`/`PUT`/`DELETE` endpoints that do not verify the `Origin` (or `Referer`) header or a synchroniser/double-submit CSRF token (note: simple form POSTs with `application/x-www-form-urlencoded`, `multipart/form-data`, or `text/plain` bypass CORS preflight).

**Fixed pattern (layered defence):**

1. Never mutate state on `GET` requests. Use `POST`, `PUT`, `PATCH`, or `DELETE`.
2. Set session cookies with `HttpOnly; Secure; SameSite=Lax` (or `SameSite=Strict` where cross-site landing links do not need immediate auth).
3. Validate `Origin` / `Referer` headers against the application's exact origin on state-changing requests, and use an anti-CSRF token (or require `Content-Type: application/json` plus custom header verification) for cookie-authenticated mutations.

**Potential side-effects of fixing:**

- Setting `SameSite=Strict` causes users clicking links from emails, Slack, or OAuth redirects to appear logged out on first landing; `SameSite=Lax` avoids this while still protecting non-GET mutations.
- Moving a legacy `GET` action (like one-click email unsubscribe or magic links) to `POST` requires an intermediate confirmation button or signed, single-use, non-cookie-authenticated token so email clients and link scanners do not accidentally trigger state changes.
- Strict `Origin` checks can fail for privacy-stripped requests or legacy proxies that omit `Origin`/`Referer`; handle missing headers carefully or combine with CSRF tokens.

### 9.2 Overly Permissive CORS

**How the attack works:**
Developers hit CORS errors during development and set `cors({ origin: true, credentials: true })` (which reflects whatever `Origin` header the caller sends) or use broken regexes (like `/example\.com/` which matches `example.com.attacker.com`). Any malicious website can now make authenticated `fetch(..., { credentials: "include" })` requests to the API and read private user data or perform actions as the victim.

**What to look for:**

- `origin: true` or `Access-Control-Allow-Origin: req.headers.origin` paired with `credentials: true`.
- `origin: "*"` on sensitive endpoints (even without cookies, this allows cross-origin reading of IP-restricted or internal-network endpoints).
- Loose origin matching using `.includes()`, `.endsWith("example.com")` (matches `evilexample.com`), or unanchored regexes.
- `Access-Control-Allow-Origin: null` allowed (sandboxed iframes send `Origin: null`).

**Fixed pattern:**

```ts
const ALLOWED_ORIGINS = new Set([
  "https://app.example.com",
  "https://admin.example.com",
]);

app.use(
  cors({
    origin(origin, callback) {
      // Allow same-origin / non-browser requests with no Origin header, or exact allowlist match
      if (!origin || ALLOWED_ORIGINS.has(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Origin not allowed by CORS"));
    },
    credentials: true,
  })
);
```

**Potential side-effects of fixing:**

- Preview deployments (Vercel/Netlify ephemeral URLs), local dev origins (`http://localhost:3000`), or partner integrations will fail with CORS errors until explicitly allowlisted per environment.
- Remember to send `Vary: Origin` when returning dynamic allowlisted origins so shared caches do not serve one origin's CORS header to another.

---

## 10. Caching Private Data

**How the attack works (Web Cache Deception & Shared Cache Leaks):**
Two misconfigurations combine to create **Web Cache Deception**:

1. A CDN or reverse proxy caches any URL ending in static file extensions (`.css`, `.js`, `.png`, `.jpg`) regardless of path.
2. The application uses a wildcard or catch-all route (e.g., `/account/*` or framework fallback layout) that renders authenticated user data even for nonexistent subpaths like `/account/x.css`.

An attacker tricks a logged-in victim into opening `https://app.example.com/account/x.css`. The app serves the victim's private account page. The CDN sees `.css` and caches that private response publicly. The attacker then visits `https://app.example.com/account/x.css` and receives the victim's cached account data.

Even without wildcard paths, authenticated API endpoints or SSR pages that omit `Cache-Control: private, no-store` can be stored by shared proxies/CDNs and served to other users.

**What to look for:**

- Authenticated routes or APIs returning private data without `Cache-Control: private, no-store` (or with `public`, `s-maxage`, or CDN caching enabled).
- Wildcard/catch-all routes (`/account/*`, `/profile/[...slug]`) serving private user data instead of returning `404` on unknown subpaths.
- CDN/Nginx/Cloudflare/CloudFront cache rules matching by file extension globally (`*.css`, `*.js`, `*.png`) instead of scoping strictly to a static asset prefix (`/assets/*`, `/_next/static/*`).

**Fixed pattern:**

```ts
// 1. Mark all authenticated/private responses non-cacheable by shared caches
res.setHeader("Cache-Control", "private, no-store");

// 2. Use exact routes, not catch-all wildcards, for private pages
app.get("/account", requireAuth, renderAccount);
// Unknown subpaths like /account/x.css now return 404
```

```nginx
# 3. Scope proxy/CDN caching strictly to dedicated static asset directories
location /assets/ {
    proxy_cache static_cache;
    proxy_cache_valid 200 7d;
}
```

**Potential side-effects of fixing:**

- Adding `no-store` disables browser back/forward cache (bfcache) and local caching on those routes, increasing origin server load and latency on repeat navigation.
- Removing catch-all wildcards can break Single Page Application (SPA) client-side sub-routes unless valid client sub-routes are explicitly defined or served as static app shells containing zero user-specific HTML.

---

## 11. Malicious File Uploads

**How the attack works:**
Users upload files (such as profile avatars, attachments, or logos) that the application stores and serves back from the same origin. An attacker uploads a valid `.svg` image containing `<script>...</script>` or `onload="..."` event handlers (or an `.html` file, or a polyglot file disguised with a fake `.png` extension or `Content-Type: image/png` header). When another user opens the uploaded file URL directly, the browser executes the attacker's JavaScript inside the application's origin, causing Stored XSS and session hijacking.

**What to look for:**

- Upload endpoints accepting `.svg`, `.html`, `.htm`, `.xml`, or unrestricted MIME types and serving them inline from the main application domain.
- Validation relying solely on filename extension or client-supplied `file.mimetype` / `Content-Type` header (attacker-controlled) rather than inspecting magic bytes or decoding the file.
- Uploaded files served without `X-Content-Type-Options: nosniff` or `Content-Disposition: attachment` (for non-image downloads).
- Missing file size limits, decompression-bomb protection (pixel flood / zip bombs), or randomised server-generated filenames (risking path traversal or overwriting existing files).

**Fixed pattern:**

```ts
import sharp from "sharp";

// Decode and re-encode uploaded images to a safe raster format (strips scripts and EXIF metadata)
const safeWebpBuffer = await sharp(uploadedBuffer, { limitInputPixels: 25_000_000 })
  .rotate()
  .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
  .webp({ quality: 82 })
  .toBuffer();

// Save with a server-generated UUID filename on an isolated storage domain/bucket
// Serve downloads with:
//   X-Content-Type-Options: nosniff
//   Content-Disposition: attachment (for non-raster user documents)
```

**Potential side-effects of fixing:**

- Re-encoding all images to WebP/PNG rejects or rasterises vector graphics (`.svg`), losing infinite scalability for crisp logos, and strips EXIF metadata (such as camera info or copyright tags) if the app needs it.
- Serving uploads from a separate sandboxed domain (e.g., `usercontent.example-cdn.com`) requires extra DNS/TLS/bucket configuration and signed URLs if uploads are private.
- `Content-Disposition: attachment` forces files (like PDFs) to download instead of previewing inline in the browser unless previewed via a dedicated sandboxed origin.
