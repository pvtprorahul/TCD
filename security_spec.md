# TRENDCALLDOOM (TCD) Security Specification

## 1. Data Invariants
1. **Default Deny**: Any path not explicitly allowed under `/movies`, `/admins`, or `/users/{uid}/private/profile` is denied for all reads and writes.
2. **Sole Verified Admin Write Lock**: Only an authenticated user with `email_verified == true` matching the designated bootstrapped admin email (`kumargoodu470@gmail.com`) or possessing a record in `/admins/{uid}` may create, update, or delete `/movies/{movieId}` documents or read unpublished drafts.
3. **No Self-Assigned Admin Roles**: Regular viewers cannot create, modify, or delete `/admins/{uid}` documents or inject `role`/`isAdmin` fields into `/users/{uid}/private/profile`.
4. **Safe Media URLs Only**: Every `embedUrl` must start with `https://`, and every `posterUrl`/`backdropUrl` must start with `https://` or `/src/assets/images/`. `javascript:` and `data:` schemes are rejected.
5. **PII Isolation**: Viewer email addresses live strictly under `/users/{uid}/private/profile` and are never readable or listable by other viewers.
6. **Strict Schema & Immutability**: Document `create` validates exact required + allowed keys, types, and length limits. Document `update` validates `isValid[Entity](incoming())`, `affectedKeys().hasOnly(...)`, immutable `createdAt`/`createdByUid`/`uid`, and server timestamps (`request.time`).
7. **Query Enforcement**: `allow list` on `/movies` requires `resource.data.isPublished == true || isAdmin()`, preventing unauthenticated scraping of unpublished drafts.

## 2. Dirty Dozen Adversarial Payloads
1. **Unauthenticated movie creation** (`POST /movies/m1` with `auth: null`) → `PERMISSION_DENIED`.
2. **Regular viewer movie creation** (`POST /movies/m1` with verified non-admin email) → `PERMISSION_DENIED`.
3. **Email spoofing attack** (`POST /movies/m1` with `email: 'kumargoodu470@gmail.com'`, `email_verified: false`) → `PERMISSION_DENIED`.
4. **Viewer self-promotion to admin** (`POST /admins/viewerUid` by viewer) → `PERMISSION_DENIED`.
5. **Admin listing other viewers' private PII** vs **Viewer reading another viewer's profile** (`GET /users/otherUid/private/profile`) → `PERMISSION_DENIED`.
6. **Shadow field injection on movie create** (adding `isVerified: true` ghost key) → `PERMISSION_DENIED`.
7. **Shadow field injection on profile create** (adding `isAdmin: true` ghost key) → `PERMISSION_DENIED`.
8. **XSS embed URL injection** (`embedUrl: "javascript:alert(1)"`) → `PERMISSION_DENIED`.
9. **Resource exhaustion ID poisoning** (`movieId` length > 128 or containing invalid chars) → `PERMISSION_DENIED`.
10. **Client-forged timestamp** (`createdAt` != `request.time`) → `PERMISSION_DENIED`.
11. **Value poisoning on movie update** (`rating: "9999"` string or `rating: 42` out-of-range) → `PERMISSION_DENIED`.
12. **Unfiltered list scraping of draft movies** (`GET /movies` where `isPublished == false` as guest) → `PERMISSION_DENIED`.
