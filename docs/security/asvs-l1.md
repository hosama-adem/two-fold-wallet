# ASVS Level 1

**Standard:** [OWASP ASVS 4.0.3](https://github.com/OWASP/ASVS/blob/v4.0.3/4.0/en/0x03-Using-ASVS.md), Level 1 only.
**Scope:** customer web, admin console, API, worker, the simulator image.
**Evidence** is a path in this repo. A row that is not a pass points at [`findings.md`](findings.md).

Level 1 is the black-box bar plus the header and cookie rules the standard marks L1. Chapters with no L1 row (most of V1, credential storage in V2.4, V6 except 6.2.1) are out of this checklist on purpose. The threat model still covers that architecture: [`threat-model.md`](threat-model.md).

| Mark | Meaning |
|---|---|
| Pass | The control is in the tree and cited. |
| Partial | The control exists and does not meet the sentence in full. |
| Gap | The control is missing. The reason is in findings. |
| N/A | The feature is not in the product, so there is no weaker version of it either. |

## V2 Authentication

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 2.1.1 | Passwords at least 12 characters | Gap | Minimum is 10. PRD ID-1. [F-01](findings.md) |
| 2.1.2 | At least 64 allowed, more than 128 denied | Pass | `minPasswordLen` / max 128 in `backend/internal/auth/password.go` |
| 2.1.3 | No truncation | Pass | The string is hashed whole. No slice of the password. |
| 2.1.4 | Unicode permitted | Pass | No character-class rule. argon2id takes the bytes. |
| 2.1.5 | Users can change their password | Gap | No change route. [F-02](findings.md) |
| 2.1.6 | Change requires current and new password | N/A | No change route, so there is no path that skips the current password. PIN set does require the password (`PUT /v1/me/pin`). |
| 2.1.7 | Breached-password check | Partial | Local blocklist in `password.go`. Shorter than the top 1,000. [F-08](findings.md) |
| 2.1.8 | Strength meter | Gap | [F-09](findings.md) |
| 2.1.9 | No composition rules | Pass | Length and the blocklist only. |
| 2.1.10 | No periodic rotation or history | Pass | Nothing rotates passwords. |
| 2.1.11 | Paste and password managers allowed | Pass | Inputs use `autoComplete` and do not block paste. `apps/web/src/app/(auth)/login/page.tsx` |
| 2.1.12 | User can reveal the password | Partial | Platform reveal and managers are not disabled. No custom toggle. [F-09](findings.md) |
| 2.2.1 | Anti-automation, ≤100 failures/hour/account | Pass | Burst 5 per minute, per IP and per phone. `backend/internal/platform/config/config.go` |
| 2.2.2 | Weak authenticators are not the only factor | Partial | Password plus phone OTP at enrollment. OTP is the product's phone proof. [F-03](findings.md) |
| 2.2.3 | Notify on authenticator change | Partial | PIN and session events are audited. There is no out-of-band mailer. |
| 2.3.1 | Initial secrets are random, short-lived, not the long-term password | Pass | OTP is random, hashed, 5 minutes, not kept as the password. `backend/internal/auth/service.go` |
| 2.5.1 | Recovery secrets not sent in clear as the new password | N/A | No recovery mail. [F-02](findings.md) |
| 2.5.2 | No password hints or security questions | Pass | None exist. |
| 2.5.3 | Recovery does not reveal the current password | Pass | Nothing returns a password. Hashes only. |
| 2.5.4 | No shared default accounts | Pass | Customers are per phone. Staff are created, not `admin`/`admin`. |
| 2.5.5 | Notify when a factor changes | Partial | Same as 2.2.3. Audit row, no push channel. |
| 2.5.6 | Recovery uses a safe mechanism | Gap | No recovery. [F-02](findings.md) |
| 2.7.1 | SMS is not the default out-of-band authenticator | Partial | Phone OTP is enrollment, not a marketed "we texted a login code" fallback. [F-03](findings.md) |
| 2.7.2 | Out-of-band codes expire within 10 minutes | Pass | `otpTTL = 5 * time.Minute` |
| 2.7.3 | Codes are single use | Pass | `ConsumeOTPTx` |
| 2.7.4 | Verifier channel is independent | Partial | The code is checked by the API, not by the browser. Delivery is the sandbox, not a carrier. |
| 2.8.1 | TOTP has a lifetime | Pass | Staff TOTP step is accepted once (`totp_last_step`). `backend/internal/admin` |

## V3 Session management

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 3.1.1 | Session tokens never in the URL | Pass | Bearer header or cookie. `sessionStorage` holds a phone, not a token. |
| 3.2.1 | New session on authentication | Pass | Login inserts a session family. Refresh reuse revokes the family. |
| 3.2.2 | ≥64 bits of entropy | Pass | Refresh token and session id are random UUIDs / token bytes, not a counter. |
| 3.2.3 | Tokens only in cookies or session storage, secured | Pass | Refresh and staff tokens are httpOnly cookies. Access token is memory. [F-11](findings.md) |
| 3.3.1 | Logout and expiry invalidate the token | Pass | Revoke sets `revoked_at`. `RequireAccess` rejects it. |
| 3.3.2 | Re-auth within 30 days at L1 | Pass | Refresh TTL defaults to 30 days. Access token 15 minutes. Staff access 30 minutes, no staff refresh. |
| 3.4.1 | `Secure` cookie | Pass | `secure: production` in `apps/web/src/lib/api/upstream.ts` and `apps/admin/src/lib/server/env.ts` |
| 3.4.2 | `HttpOnly` | Pass | Both cookies. |
| 3.4.3 | `SameSite` | Pass | Customer `lax`. Staff `strict`. |
| 3.4.4 | `__Host-` prefix | Pass | Production names. Dev stays on the short name so localhost HTTP still works. [F-12](findings.md) |
| 3.4.5 | Precise `Path` | Pass | `path: "/"` and no `Domain`, which is what `__Host-` requires. |
| 3.7.1 | Sensitive actions need a full session or a step-up | Pass | Money routes use `RequireAccess`. PIN checks the transaction. Staff routes need the TOTP session. |

## V4 Access control

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 4.1.1 | Rules enforced on a trusted service | Pass | API handlers. The console middleware is a redirect, and the comment says so. |
| 4.1.2 | Users cannot edit the attributes the policy uses | Pass | User id comes from the token, not the body. |
| 4.1.3 | Least privilege | Pass | Staff roles in `backend/internal/admin/roles.go`. Admin does not inherit finance. |
| 4.1.5 | Fail closed | Pass | Missing bearer, bad signature, and risk-engine query errors do not become "allow". |
| 4.2.1 | No IDOR on create, read, update, delete | Pass | Owner mismatches on money resources are 404. |
| 4.2.2 | CSRF on cookie-authenticated actions | Pass | Staff cookie is SameSite=Strict, and the console rejects a cross-origin write. Customer refresh cookie is SameSite=Lax and is not a bearer the browser can attach to a foreign site as `Authorization`. |
| 4.3.1 | Admin interfaces use MFA | Pass | Staff TOTP before a console session. |
| 4.3.2 | No directory browsing | Pass | No static file listing. Next does not serve a directory index of source. |

## V5 Validation, sanitization, encoding

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 5.1.1 | HTTP parameter pollution | Pass | Handlers bind one JSON body. Query parsing is explicit. |
| 5.1.2 | Mass assignment | Pass | Request structs list the fields they accept. sqlc writes named columns. |
| 5.1.3 | Positive validation | Partial | Phones, amounts, UUIDs, and enums are checked. Free-text notes are length-capped, not an allow-list of characters. |
| 5.1.4 | Structured data against a schema | Pass | OpenAPI plus the Go structs. Web forms use zod. |
| 5.1.5 | Redirect allow-list | Pass | The console redirect is to its own `/login`. No open `next=` to another origin. |
| 5.2.1 | HTML sanitizer for WYSIWYG | N/A | No rich-text editor. |
| 5.2.2 | Unstructured data length and characters | Pass | Notes and display names are bounded. |
| 5.2.3 | Mail header injection | N/A | No mail sender. |
| 5.2.4 | No `eval` of user input | Pass | No `eval` of a request. CSP allows `'unsafe-eval'` only in development, for the Next compiler. |
| 5.2.5 | Template injection | Pass | No server template renders user strings as code. React escapes text. |
| 5.2.6 | SSRF | Pass | The API calls `PROVIDER_BASE_URL`, not a URL from the customer. |
| 5.2.7 | SVG script | N/A | No SVG upload. |
| 5.2.8 | Markdown / CSS / template upload | N/A | No such renderer. |
| 5.3.1 | Context-aware output encoding | Pass | React text nodes. API is JSON. |
| 5.3.2 | Unicode preserved | Pass | UTF-8 JSON. Noto Ethiopic is a font, not a transliteration. |
| 5.3.3 | XSS encoding | Pass | React plus the document CSP. |
| 5.3.4 | Parameterized queries | Pass | sqlc. |
| 5.3.5 | SQL escaping where parameters are absent | N/A | Queries are parameterized. |
| 5.3.6 | JSON injection / `eval` of JSON | Pass | `JSON.parse` and `encoding/json`. |
| 5.3.7 | LDAP injection | N/A | No LDAP. |
| 5.3.8 | OS command injection | N/A | No shell of user input. |
| 5.3.9 | LFI / RFI | Pass | No user path is opened. KYC stores object keys, not files (`backend/internal/kyc/doc.go`). |
| 5.3.10 | XPath or XML injection | N/A | No XML parser on user input. |
| 5.5.1 | Serialized objects integrity | N/A | No language-native deserialization. JSON only. |
| 5.5.2 | XML parser hardening | N/A | No XML. |
| 5.5.3 | Untrusted deserialization | Pass | JSON into structs. Unknown fields do not become types. |
| 5.5.4 | `JSON.parse`, not `eval` | Pass | Both web apps. |

## V6 Cryptography

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 6.2.1 | Crypto errors fail closed, no padding oracle | Pass | HMAC compare is constant-time in the webhook verifier. A bad signature is 401 and no journal. AES-GCM failures return an error, not a partial plaintext. |

V2.4 (argon2id, unique salt) is Level 2 in ASVS 4.0.3. It is implemented anyway: `backend/internal/auth/password.go`.

## V7 Error handling and logging

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 7.1.1 | Logs do not contain credentials or payment secrets | Pass | `audit.Record` rejects those keys. Access log is method, route template, status, duration, ids. |
| 7.1.2 | Logs do not contain other sensitive data | Pass | User id is a UUID. Phone numbers are masked in recipient lookup. |
| 7.4.1 | Generic message plus an id | Pass | problem+json. Panics do not return a stack. `X-Request-ID` is on the response. |

## V8 Data protection

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 8.2.1 | Sensitive responses are not cached | Pass | `Cache-Control: no-store` on the API and on document responses. |
| 8.2.2 | Browser storage has no secrets | Pass | The signup password is memory, not `sessionStorage`. Refresh cookie is httpOnly. Hide-balance is a UI flag. [F-04](findings.md) |
| 8.2.3 | Client storage cleared on logout | Pass | Logout clears the refresh cookie and the in-memory access token. |
| 8.3.1 | Secrets not in the query string | Pass | Tokens are headers or cookies. |
| 8.3.2 | Export or delete on demand | Partial | Activity export exists. Account deletion does not. Sandbox data, not a production privacy program. |
| 8.3.3 | Clear notice and consent | Partial | The product copy says simulated money. There is no separate consent record. |
| 8.3.4 | Sensitive data identified | Pass | The asset table in [`threat-model.md`](threat-model.md). |

## V9 Communications

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 9.1.1 | TLS for all client connectivity | Partial | HSTS is sent. The laptop sandbox is HTTP. [F-06](findings.md) |
| 9.1.2 | Strong cipher suites only | N/A | No TLS terminator in this repo. The header is ready for one. |
| 9.1.3 | TLS 1.2+ only | N/A | Same as 9.1.2. |

## V10 Malicious code

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 10.3.1 | Signed auto-update | N/A | No updater. |
| 10.3.2 | No code from untrusted sources | Partial | App bundles are same-origin. Development `/docs` loads Redoc from a CDN. [F-10](findings.md) |
| 10.3.3 | Subdomain takeover | N/A | No hosted DNS in this repo. |

## V11 Business logic

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 11.1.1 | Flows stay in order | Pass | Verify before an active wallet. PIN before send. Maker before checker. |
| 11.1.2 | Human-time, not instant replay of a whole flow | Partial | Auth is rate limited. Transfers are not delayed to "feel human". Idempotency stops the double post, which is the money bug. |
| 11.1.3 | Per-user limits | Pass | KYC tier limits, enforced at confirm. |
| 11.1.4 | Anti-automation | Pass | Auth buckets, body limit, idempotency `409 request_in_progress`. |
| 11.1.5 | Limits from the threat model | Pass | Risk rules: allow, flag, hold, block. This document is the model those rules sit under. |

## V12 Files

KYC accepts storage keys, not bytes (`backend/internal/kyc/doc.go`). There is no upload handler.

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 12.1.1 | Reject huge files | Pass | 1 MiB body cap. No file body today. |
| 12.3.1 | Filenames are not filesystem paths | Pass | Keys are strings stored on the row. |
| 12.3.2 | No local file disclosure via the name | Pass | Same. |
| 12.3.3 | No RFI via the name | Pass | Same. |
| 12.3.4 | Reflective file download | Pass | API JSON is `Content-Disposition: attachment`. |
| 12.3.5 | Metadata not passed to a shell | Pass | No shell. |
| 12.4.1 | Untrusted files outside the web root | N/A | No file bytes stored. |
| 12.4.2 | Antivirus | N/A | No file bytes stored. |
| 12.5.1 | Allow-listed extensions on the web tier | Pass | Next serves its build output, not a user directory. |
| 12.5.2 | Uploads are not executed as HTML | N/A | No upload URL. |
| 12.6.1 | Allow-list of outbound hosts | Partial | Provider base URL is configuration, not a customer field. |

## V13 API

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 13.1.1 | Same parser everywhere | Pass | JSON in, JSON out. One OpenAPI document per audience. |
| 13.1.3 | URLs do not carry secrets | Pass | Same as 3.1.1. |
| 13.2.1 | HTTP methods match the action | Pass | Gin routes. A missing route is 404, not a default handler that writes. |
| 13.2.2 | JSON validated before use | Pass | Bind, then domain checks. |
| 13.2.3 | Cookie-authenticated APIs resist CSRF | Pass | Same as 4.2.2. |
| 13.3.1 | XSD validation | N/A | No XML API. |

## V14 Configuration

| ID | Requirement | Mark | Evidence |
|---|---|---|---|
| 14.2.1 | Components up to date, checked at build | Pass | `security` job: govulncheck, `pnpm audit`, Trivy. [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) |
| 14.2.2 | Samples and debug apps removed | Partial | `/docs` is development-only. The simulator is a deliberate sample rail. |
| 14.2.3 | CDN assets use SRI | Partial | Fonts are self-hosted via `next/font`. Redoc is the exception in [F-10](findings.md). |
| 14.3.2 | Debug off in production | Pass | Gin release mode when `APP_ENV` is production or test. pprof listens only if `PPROF_ADDR` is set. |
| 14.3.3 | No version banner | Pass | `poweredByHeader: false` on both apps. Gin does not advertise a version. |
| 14.4.1 | Content-Type on responses | Pass | JSON and problem+json. Health included. |
| 14.4.2 | API responses as attachments | Pass | `Content-Disposition: attachment; filename="api.json"` on `/v1`, `/admin`, `/webhooks`. |
| 14.4.3 | CSP | Pass | Document CSP on both apps. API CSP is `default-src 'none'`. |
| 14.4.4 | `nosniff` | Pass | Apps and API. |
| 14.4.5 | HSTS, including subdomains | Pass | `max-age=63072000; includeSubDomains` on the API. Apps add `preload`. |
| 14.4.6 | Referrer-Policy | Pass | `no-referrer`. |
| 14.4.7 | Framing denied | Pass | `frame-ancestors 'none'` and `X-Frame-Options: DENY`. |
| 14.5.1 | Only methods in use | Partial | Unknown paths 404. Gin still answers the methods it registered. There is no global method allow-list with an alert. |
| 14.5.2 | `Origin` is not an auth decision | Pass | Auth is the bearer or the staff cookie. Origin is an extra CSRF check on console writes, not the identity. |
| 14.5.3 | CORS allow-list, not `*` | Pass | The browser talks to its own origin. The API does not reflect `Access-Control-Allow-Origin: *`. |

## How to re-check

```bash
cd backend && go install golang.org/x/vuln/cmd/govulncheck@latest && govulncheck ./...
pnpm audit --audit-level=high
docker build -f backend/Dockerfile.simulator -t twofold-simulator:ci backend
# then the Trivy step in .github/workflows/ci.yml
```

A new high or critical result does not get an ignore comment. It is fixed, or it gets a row in [`findings.md`](findings.md) before the job is told to allow it.
