# VigaBSS Architecture

> This is the canonical architecture and engineering-contract document for all
> coding agents and contributors. `AGENTS.md` and `CLAUDE.md` are entrypoints;
> they must point here instead of carrying duplicate architecture descriptions.

VigaBSS is an open-source, Mexico-focused ISP management platform. It covers
customer operations, plans and contracts, billing and CFDI, payments, RADIUS and
NAS management, FTTH and wireless operations, inventory, ticketing/NOC,
regulatory workflows, automation, resellers, and a subscriber self-service
portal.

Release identity comes from the root `package.json` and is exposed at runtime by
`src/product.js`. Do not duplicate version numbers, route counts, page counts,
test counts, table counts, or migration counts here; those values change often
and must be derived from the repository.

## How to use this document

- Read this file in full before planning, changing, testing, or reviewing code.
- Treat the implementation as ground truth. If this file disagrees with current
  code, verify the behavior and correct this file in the same change.
- Update this file when a change alters a subsystem boundary, request or data
  flow, authentication/authorization, persistence model, public contract,
  background runtime, deployment topology, or required validation command.
- Do not add endpoint inventories or other volatile snapshots. Link to the
  source-of-truth file instead.
- Keep agent behavior in `AGENTS.md`, Claude-only workflow in `CLAUDE.md`, and
  operator/user instructions in `README.md` and `docs/`.

## System context

VigaBSS is a pnpm workspace with a CommonJS Node.js backend, two authentication
and route surfaces within one React SPA/bundle, and a Playwright package:

```text
Staff browser / Subscriber browser
                |
         Nginx or Ingress
                |
     React/Vite SPA + Express 5
                |
    auth -> org scope -> RBAC -> route
                |
       controllers and services
          |                 |
  MySQL/MariaDB       network/external systems
  shared or isolated  RADIUS, NAS, SNMP, PAC,
  tenant databases    payment, email/SMS, webhooks
          |
   optional read replica

Optional Redis supports cache/queues. The Node process also owns scheduled
work, WebSockets, FireRelay tunnels, the optional embedded RADIUS server,
SNMP trap reception, and WireGuard runtime coordination.
```

The supported toolchain is Node.js 24 or newer and pnpm 10 or newer. The exact
pnpm version is pinned by `packageManager` in `package.json`.

## Repository map

| Path | Responsibility |
| --- | --- |
| `src/app.js` | Express construction, global middleware, health surfaces, API mounts, docs, static frontend, and error handling |
| `src/server.js` | Process startup and shutdown; database check, schedulers/workers, HTTP/WS/UDP services, and optional runtimes |
| `src/routes/` | REST routers and route-level authentication, organization scope, permission, feature, rate-limit, and validation composition |
| `src/middleware/` | Authentication, RBAC, organization context, validation, rate limiting, security controls, and request context |
| `src/middleware/schemas/` | Hand-written request validation definitions, also consumed by OpenAPI generation |
| `src/controllers/` | Reusable and resource-specific HTTP handlers; `crudController.js` supplies common CRUD behavior |
| `src/services/` | Domain logic, external adapters, scheduled work, queues, monitoring, billing, provisioning, and communication |
| `src/models/` | MySQL-backed models, mostly extending `BaseModel` |
| `src/graphql/` | GraphQL Yoga schema, resolvers, context, and field-level authorization |
| `src/workers/` | Optional background queue workers |
| `src/config/` | Environment-backed configuration, database routing, and integration configuration |
| `src/scripts/` | Migration, rollback, seed, backup, OpenAPI, integrity checks, and administrative CLI tools |
| `src/utils/` | Shared errors, logging, OpenAPI generator, security helpers, and cross-cutting utilities |
| `frontend/src/App.tsx` | Staff and subscriber client-side route tree |
| `frontend/src/nav/routes.ts` | Canonical staff navigation registry and route visibility metadata |
| `frontend/src/api/` | Generated OpenAPI types, typed client, authenticated raw fetch, and API helpers |
| `frontend/src/auth/` | Staff/portal auth contexts, route guards, and UI permission helpers |
| `frontend/src/pages/` | Staff and subscriber pages |
| `frontend/src/i18n/locales/` | Frontend translations for English, Spanish, and Brazilian Portuguese |
| `database/migrations/` | Sequential, append-only forward migrations |
| `database/rollbacks/` | Matching rollback scripts |
| `database/schema.sql` | Full current schema for fresh installs; must mirror structural migrations |
| `tests/` | Backend Jest/Supertest tests, schema contract tests, and real-DB test support |
| `e2e/` | Playwright end-to-end flows |
| `docs/openapi.json` | Generated and committed REST contract consumed by the frontend type generator |
| `docker-compose*.yml`, `Dockerfile` | Development, production, test, E2E, build, and host-Nginx container topologies |
| `k8s/`, `charts/` | Kubernetes manifests and Helm chart |
| `install.sh`, `redeploy.sh`, `deploy/` | Installation and operational deployment tooling |

## Install mode: live or test

There is exactly ONE live/test switch, for the whole install: the environment
variable `INSTALL_MODE` (`config.install.mode`), read through
`src/utils/installMode.js` (`installMode()`, `isTestInstall()`,
`fiscalEnvironment()`, `environmentForMode()`).

- `live` is the default. A production install sets nothing. Real payments,
  fiscally valid invoices; test credentials are refused.
- `test` is only for the developer's demo or maintenance server. Nothing real
  can happen from it; live credentials are refused.

What follows the switch:

| Area | live | test |
|---|---|---|
| Stripe gateway keys (`routes/paymentGateways.js`) | only `sk_live_`/`rk_live_` | only `sk_test_`/`rk_test_` |
| Stripe webhook events (`routes/paymentWebhooks.js`) | only `livemode: true` | only `livemode: false` |
| CFDI stamping and new PAC rows (`cfdiService`, `routes/pacProviders.js`) | `production` | `sandbox` |
| Simulator PAC | refused | available |
| Web interface | nothing | DEV MODE badge beside the version (`Layout.tsx`), notices on gateways, PACs and billing pages |

The signed-in user carries `install_mode` (`enrichAuthUser` in
`routes/auth.js`); the frontend reads `user.install_mode` and asks no other
endpoint. WhatsApp does not follow the switch: Meta's test and real numbers use
the same kind of credentials.

Rules for new work:

- An integration with a sandbox reads `isTestInstall()`. Do not add an
  "environment", "sandbox" or "test mode" field for a person to choose, per
  organization, per provider row or per record, and do not add a second switch.
- A stored `environment` column (`payment_gateways.environment`,
  `pac_providers.environment`, `cfdi_documents.pac_environment`) is derived by
  the server and records what happened; it is never taken from a request.
- A production install must work with `INSTALL_MODE` unset.

## Backend runtime and HTTP surfaces

`src/server.js` validates production configuration, verifies the primary
database, reports pending migrations, starts the scheduler and optional queue
workers, initializes WireGuard state, starts HTTP, attaches FireRelay and browser
WebSocket servers, starts the SNMP trap receiver and optional embedded RADIUS
server, and drains them on shutdown.

`src/app.js` owns the HTTP security and routing stack. Important surfaces are:

- `/api/v1/*` is the only REST and GraphQL prefix. There is no unversioned
  `/api/*` copy of the router (removed before the first install); limiters and
  guards are mounted on the `/api/v1` paths only. `/api/docs` is the one route
  outside it.
- `/api/v1/graphql` is GraphQL Yoga behind authentication, organization scope,
  API-token scope checks, and per-root-field permission checks.
- `/health`, `/healthz`, `/health/live`, and `/health/ready` are health surfaces
  with intentionally different liveness/readiness depth.
- `/metrics` exposes Prometheus metrics outside the versioned API router.
- `/acs/cwmp` is the text/XML TR-069 endpoint and intentionally sits outside
  the JSON API/authentication surface. Who answers it depends on
  `TR069_SERVER`: `genieacs` in `docker-compose.prod.yml` (see "Customer
  routers (GenieACS)"), or the built-in server described here, which is parked
  there and still used by development, tests and the Helm chart. It authenticates every CWMP message
  itself (HTTP Basic: the CPE's own credentials, or `ACS_USERNAME`/
  `ACS_PASSWORD` for first contact by a CPE with none), never resolves a device
  by serial+OUI without that, has its own per-IP limiter, and reads its body
  only as bounded XML text — the global JSON/form parsers skip it and the
  CWMP parser is a linear tokenizer with no DTD/entity processing. It follows
  the CWMP session: an Inform is always answered with InformResponse and a
  `cwmpsid` session cookie (kept in the shared cache), queued RPCs go out one
  per empty POST or response, and an empty 204 ends the session. Within a
  session the cookie identifies the device. `reap_stuck_cpe_tasks` fails
  tasks left in_progress for 30 minutes.
- API documentation is mounted by `src/utils/openapi.js`.
- The production backend serves `frontend/dist` and falls back to the SPA for
  non-API routes (`src/middleware/staticAssets.js`): hashed `/assets/*` are
  immutable and served from the `.gz` beside them, `index.html` is no-cache.
  Every page but the sign-in and not-found screens is a lazy route, and locale
  catalogues load on demand (FE-21). `frontend/scripts/postbuild.mjs` fails the
  build when the initial JavaScript passes its gzipped budget, writes the
  `.gz` files, and moves the hidden source maps out of `dist/`. Frontend REST
  calls written by hand use `src/api/apiFetch.ts` (FE-20), never bare `fetch`.

Global middleware establishes request IDs, security headers, CORS, bounded body
parsing, cookie parsing, output-oriented XSS posture, request logging, metrics,
rate limits, and CSRF defense. Webhook and collector routes have deliberate raw
body, parser, authentication, and limiter exceptions. Never make a global
middleware change without checking those machine-to-machine paths.
`orgScope` applies the per-organization API limiter and then, for an API
token, that token's `api_key_rate_limits` policy (`apiTokenConfiguredLimiter`),
counted once per request on every route including `/graphql`.

A typical protected domain request follows this chain:

```text
authenticate -> orgScope -> requirePermission -> validate -> handler
             -> service/controller -> model/database -> serialized response
```

Not every route uses the generic chain: public auth, subscriber portal,
webhooks, collectors, install-operator endpoints, RADIUS accounting, GraphQL,
and ACS have specialized boundaries. Inspect the router before copying a nearby
pattern. Literal paths such as `/stats` and `/assignable-users` must be mounted
before a parameter route such as `/:id`.

Errors use a common `{ error: { code, message, ... } }` envelope and include the
request ID when one is available. Reuse the error classes and central handler
instead of inventing endpoint-local error shapes.

## Identity, organization scope, and authorization

These are security boundaries, not convenience conventions.

### Authentication

Staff/API authentication is implemented in `src/middleware/auth.js` and accepts:

- a Bearer JWT;
- the SPA's HTTP-only access cookie; or
- an API key through `X-API-Key`.

Subscriber-portal access JWTs are a separate credential class. They are signed
with a portal-only key derived from `JWT_SECRET`, carry `aud: vigabss-portal`
and `type: 'portal'`, and are issued and verified only through
`src/utils/accessTokens.js`. Staff verification (`authenticate()`, GraphQL,
SSE, and the browser WebSocket hub) uses `verifyStaffAccessToken`, which also
rejects any token claiming the portal type or audience; `portalAuthenticate`
uses `verifyPortalAccessToken`. Never verify an access JWT with a raw
`jwt.verify(..., JWT_SECRET)` on a new surface: a `clients.id` must never be
resolved as a `users.id`. Staff tokens are minted only by
`signStaffAccessToken` and carry `type: 'staff'`, `aud: vigabss-staff`,
`iss: vigabss` and a `jti`; `verifyStaffAccessToken` requires all of them
(SEC-23). Tests that sign staff tokens by hand use `tests/helpers/staffJwt.js`.
Derive any other key from `JWT_SECRET` with HKDF and its own label, as the
portal, MFA and WhatsApp-pepper keys do; never reuse the secret itself.

Refresh tokens rotate on every use and a replay of a rotated one is treated as
theft (migration 509). A rotated staff row is kept with `consumed_at` until it
expires, and presenting it deletes its whole `token_family`; a rotated portal
row has `rotated_at`, and presenting it revokes every portal session of the
client. Logout ends the token's family. `GET /auth/sessions` lists the caller's
live sign-ins and `DELETE /auth/sessions/:id` ends one.

Both access-token classes carry a token version (`tv`): `users.token_version`
for staff and `clients.portal_token_version` for the portal (migration 482).
`authenticate()` and `portalAuthenticate` refuse a token whose version no
longer matches the account's. Anything that should end an account's sessions
calls `src/services/sessionRevocation.js`, which bumps the version and deletes
(staff) or revokes (portal) the refresh sessions: password resets and changes,
an admin change of a user's password, email, status, group or role, archiving
a user, and setting a portal password. A new surface that mints an access
token must embed the current version; one that verifies a token must compare
it.

A staff password is governed by the password policy of the user's home
organization (`src/services/passwordPolicyService.js`; built-in defaults of 8
characters and 5 attempts / 15 minutes when no `password_policies` row is
active). Every path that sets a password applies its composition rules
(register, change, reset, `hashPasswordField` for administrator-set
passwords); change and reset also refuse the last `history_count` passwords
(`password_history`), sign-in failures lock by its lockout settings, and a
password older than `rotation_days` sets `must_change_password` at password
sign-in. WebAuthn is not implemented: `POST /security-admin/webauthn` returns
501 and no sign-in path reads `webauthn_credentials`.

Staff with TOTP enabled sign in in two steps. `POST /auth/login` (and an SSO
callback) returns a 5-minute `type: 'mfa'` challenge signed with a third
derived key; it sets no cookies and creates no session, and
`verifyStaffAccessToken` rejects it. Only `POST /auth/login/2fa` exchanges it,
with a single-use TOTP step or backup code, for a session. Any new path that
mints a staff session must apply `authService.requiresSecondFactor()` first.

Since migration 013 every sign-in attempt is audited through
`src/services/loginSecurityService.record` with the IP and browser in the
`audit_logs.ip_address`/`user_agent` columns (and `new_values`): staff
`login_success` (password, 2FA, SSO), `login_failed` (`new_values.reason`:
`unknown_account`, `inactive_account`, `account_locked`, `wrong_password`),
`login_mfa_failed`, `account_locked` (the failure that locked it), and the
portal's `portal_login_success` / `portal_login_failed` /
`portal_account_locked`. A failure for an email nobody has goes to the
install scope (`organization_id` NULL). The person signing in gets the same
answer as before. `user_sessions` now keep the sign-in's `ip_address` and
`user_agent`, carried through refresh rotations. Every failure also counts
against its IP (`noteFailure`, a `cacheService` fixed window): at
`LOGIN_IP_BLOCK_THRESHOLD` (20) failures in `LOGIN_IP_BLOCK_WINDOW_MINUTES`
(60) the IP gets a `login_ip_blocks` row for `LOGIN_IP_BLOCK_HOURS` (24), then
7 and 30 days if it returns within 30 days (`login_ip_auto_blocked`).
`middleware/loginIpGuard.js` refuses a blocked IP with 429 `LOGIN_IP_BLOCKED`
and `Retry-After` on `POST /auth/login`, `/auth/login/2fa` and
`/portal/auth/login`, before any password work, counting the refusal on the
row instead of auditing it. Private, loopback, link-local, CGNAT and
`LOGIN_IP_BLOCK_EXEMPT` addresses are never counted, blocked or looked up,
and a guard lookup error lets the request through (the account lockout and
the per-IP `authLimiter` still apply). Blocks are install-wide, so
`/security-admin/login-ip-blocks` needs `login_ip_blocks.view`/`.manage` and
the install operator.

SSO (`src/services/ssoService.js`) may only sign in accounts that belong to the
configuring organization alone, never an install operator or super-admin, and
links each account to the IdP identity (`user_sso_identities`, bound by
`organization_id`). The `/sso/:orgId` admin endpoints require `:orgId` to be the
caller's active organization unless the caller has global access, and refuse
API tokens.

The Authorization header takes precedence over the browser cookie. The active
organization is resolved into the authenticated principal and carried as
`req.user.organizationId`; `orgScope` validates it and exposes `req.orgId`.
Downstream code must use `req.orgId`, not `req.organizationId`, and must never
trust an arbitrary organization ID in a request body.

`X-Org-Id` is not the organization authority in the current middleware. Staff
organization switching re-resolves access and issues credentials for the new
active organization; API keys are bound to their stored organization. Do not
revive older header-based examples as an authorization mechanism.

### Database tenant routing

Most tenant-owned rows carry `organization_id`, and every read/write must bind
the active organization. `src/config/database.js` also wraps an org-scoped
request in `AsyncLocalStorage`. Organizations configured for database isolation
are routed to a bounded, invalidatable tenant pool; other organizations use the
shared primary database.

- Use the exported `db` module; do not create ad-hoc pools in domain code.
- Use `db.withPrimaryContext(...)` for installation-wide identity, registry, or
  fleet work that must escape a tenant database context.
- Use `db.queryReplica(...)` for read-only reporting/dashboard work where the
  existing pattern permits replica lag.
- Keep every statement in a transaction on the same acquired connection. A
  guard on one pooled connection and a write on another is not atomic.
- Passing `organizationId = null` to a service does not reset database routing;
  use the explicit primary context for global work.
- A tenant-owned row that references another tenant-owned row (`client_id`,
  `contract_id`, `assigned_to`, a related or merge-source id, ...) must verify
  that reference in `req.orgId` on create, update, and any derivation step (for
  example quote -> invoice conversion); reject a foreign or missing reference
  with a 422 `ValidationError`. See `assertServiceOrderFks`, `assertQuoteFks`
  and `assertTicketFks` in `src/routes/`; the shared table-map form is
  `assertOwnedReferences`/`ownedReferences` in `src/utils/ownedReferences.js`.
  A billing document's `contract_id` must also belong to the document's own
  client, and a side effect driven by a stored reference (a paid invoice
  reconnecting its contract) re-binds the org at use time instead of trusting
  the stored id. Display joins to a referenced row (client name, device name,
  ...) must also bind the joined row's `organization_id` to the base row's, so
  a legacy foreign id can never surface another tenant's data.
- Child tables without their own `organization_id` (for example
  `ticket_comments`, `ticket_relations`, `ticket_time_logs`) are scoped only
  through their parent: load the parent by id **and** `req.orgId` before any
  child read or write, and 404 on a miss (tickets: `requireOwnedTicket` in
  `src/routes/tickets.js`).
- Subscriber-portal queries must bind `req.client.organizationId` as well as
  `req.client.id`, using null-safe `organization_id <=> ?` because single-tenant
  installs may store NULL organization IDs. A `client_id` match alone is not a
  tenant boundary. Services called from the portal (`portalServiceRequestService`,
  `whatsappService`) take the org as an argument and refuse `undefined` via
  `src/utils/requireOrgId.js`.
- The WhatsApp webhook has no org context, so its phone- and code-keyed
  lookups (binding resolution, code verification, per-phone conversation
  state) are install-wide by design. Every client-keyed WhatsApp query still
  binds an org: the portal client's, or for the bot the org of the already
  resolved `whatsapp_links` row, never a payload value.
  `whatsapp_conversation_state` has no `organization_id` and is scoped through
  its parent `clients` row.

Reseller scoping by `reseller_id` is an additional business filter, not a hard
tenant boundary and not a substitute for `organization_id`/tenant routing.
Which resellers a staff caller may act on is resolved server-side by
`src/middleware/resellerScope.js` (`req.resellerScope`) for every
`/resellers`, `/reseller-portal` and `/reseller-app` route: a `reseller_user_bindings` row
(migration 471) confines the user to that reseller and its sub-resellers
(404 outside it, lists filtered) whatever permissions it holds; an unbound
user in the `reseller_admin` group is refused with 403; other unbound staff
reach every reseller in their organization through ordinary permissions.
Binding management (`PUT/DELETE /resellers/:id/users/:userId`) needs
`resellers.update` and `users.update` and is refused to bound callers. A
custom group meant for reseller staff must have its users bound.

A bound user works in the reseller app (`src/routes/resellerApp.js`,
`/api/v1/reseller-app`, the SPA's `/punto`): its subtree's clients, the plans
its reseller may offer (the `reseller_allowed_plans` of its top-level
reseller, which its sub-resellers share, or every active plan when there are
none), and lead sign-ups that the ISP converts; every route there answers
403 to an unbound caller. `src/middleware/resellerFence.js`, mounted on the
v1 router before the routes, confines any bound principal (session or API
token, not a validated global-access principal) to `/auth`, `/2fa`,
`/security-admin/webauthn` (its own passkeys), `/notifications`,
`/reseller-app`, `/resellers` and `/reseller-portal`; any
other path is 403 whatever its group grants. The same fence confines a
carrier (a user whose `users.group_id` is the seeded system group `carrier`,
`src/services/carrierAccount.js`; `authenticate` carries the group id on
`req.user` as a non-enumerable `groupId`) to those account prefixes and
`/carrier-app`; a user who is both gets only the account prefixes, so both
directions are refused (422): binding a carrier to a reseller
(`PUT /resellers/:id/users/:userId`), and giving the carrier group to a user
bound to a reseller in any of its organizations (`PUT`/`PATCH /users/:id`,
`PATCH /users/:id/group`). The fence authenticates the
request itself (route guards are idempotent), skips public routes and
requests without credentials, and shares one binding lookup per request with
`resellerScope` (`bindingForRequest`). Like `orgScope`, it and the
`reseller_binding` of `/auth/me` run only when the database module has
`withTenantContext`, which the real module always has; query-only test
doubles skip them. A lead captured there carries `leads.reseller_id`, which
`lifecycleService` copies to the client on conversion when that reseller is
still live in the organization. A bound caller may not set `commission_rate`
or `status` on `POST`/`PUT /resellers`; logins (`POST /resellers/:id/users`),
allowed plans, suspension, plan prices and the
resource and billing-entity writes are org-level only (a binding may be given
to a user in any group, so the binding, not the group, decides). The fence
also covers real-time feeds: the staff WebSocket hub refuses a bound user or a
carrier, and `realtimeAccess.stillAuthorized` ends an open SSE, GraphQL or
WebSocket stream once its user is bound or moved into the carrier group. Reseller-facing reads name their columns: no
`SELECT *` row from `clients` (portal and reset hashes, CURP, notes) or
`invoices` reaches a reseller. `GET /reseller-app/leads/:id/feasibility`
deliberately does not return the staff desk-check payload: the reseller picks
the coordinates, so it gets a summary (zones that are `active` or `degraded`,
and AP/ODF proximity as distance bands within 3 km, free FTTH ports as a
boolean) without device or frame ids, names, coordinates, RF figures or error
text, and `POST /reseller-app/leads` has a per-reseller limiter
(`RATE_LIMIT_RESELLER_SIGNUP`).

A bound user with `reseller_app.collect` also collects cash for the ISP
(phase 2, migration 004, `src/routes/resellerAppCollect.js`,
`src/services/resellerCollectionService.js`). The reseller is the ISP's
commission agent: the ISP stays the provider and the CFDI issuer, and a
collection is an ordinary completed cash payment of the client (forma 01,
`recorded_by` the user) carrying `payments.reseller_id`, which only this path
sets (not fillable; staff create and update drop it; the staff list shows
`reseller_name` and filters on it). Money is booked per collecting reseller,
the top-level reseller of the user's binding
(`resellerLedgerService.collectingResellerId`; `req.resellerScope.rootId` is
the bound reseller, which may be a sub-reseller), whoever owns the client, in
the append-only `reseller_ledger_entries`
(`src/services/resellerLedgerService.js`, never updated or deleted): a
collection adds its amount, its void and a deposit subtract, an adjustment is
signed, and sealing a cash bag subtracts its declared amount (`bag_sealed`,
phase 3, migration 006). The balance (what the reseller owes) is the sum and
is also `cash_on_hand`; `in_bags` is the declared amount of its cash bags
that are sealed and not yet received (`ready_for_pickup`, `in_transit`),
reported for information and subtracted nowhere; the effective limit is
`resellers.credit_limit` or
the per-organization setting `reseller_default_credit_limit`, and
`available_to_collect` is the limit minus the cash on hand, never below 0
(the room left), and `limit_reached` is cash on hand ≥ limit. The limit is
where the reseller must fill a bag, not a cap on a payment (owner decision,
2026-11-08): the collection that crosses it goes through in full.
A sub-reseller's users collect, read `/me` money, `/ledger`, the day's list
and receipts, and void against that top-level reseller, which is the only one
staff deposit on; the bound sub-reseller must also be active to collect.
`POST /reseller-app/payments` runs in one transaction that locks the client's
invoices first, then the collecting reseller row FOR UPDATE (every writer of a
reseller's own money takes that lock) and, in ascending id order with it, the
reseller that earns the client's commission in share mode (phase 4 lock order,
see "Reseller commissions" below), all before its first plain read (DAL-04:
under REPEATABLE READ that read fixes the snapshot the balance_due subquery,
the over-allocation trigger and the credit check read), refuses with 409
`CREDIT_LIMIT` only when the
cash on hand has already reached the limit (`limit_reached`; a seal or a
deposit brings it back under),
opens the user's cash session if none is open, inserts the payment, writes
the client-ledger credit (`billingService.recordPaymentCredit`), allocates
oldest invoice first or to the chosen invoices with the allocate-auto
waterfall (`getInvoicesWithBalance`, `allocateAcrossInvoices`) and appends the `collection` entry with the payment
and session ids; `payment.received`, `reconnectIfSuspended` per invoice it
paid off and `repService.maybeGenerateRep` per allocation run after commit and
only log a failure. An `Idempotency-Key` (per user, `idempotency_keys`, 24 h)
replays the first answer. A reseller may collect from any subscriber of the
organization: its own subtree's clients are fully visible, any other is found
only by an exact customer number or phone (`GET /reseller-app/collect/lookup`,
limited per collecting reseller by `RATE_LIMIT_RESELLER_LOOKUP` per window and
`RATE_LIMIT_RESELLER_LOOKUP_DAILY` per 24 h, since customer numbers are
sequential) with a masked name and no
contact data, and the lookup hands out a 15-minute HMAC token
(`src/utils/collectToken.js`, key derived from `JWT_SECRET` by HKDF) binding the
organization, client and bound reseller, which the payment takes instead
of a client id. A void (`POST /reseller-app/payments/:id/void`) is allowed only
to the collecting reseller and, within it, to the user whose cash session holds
the collection (409 `NOT_YOUR_COLLECTION` for a colleague; the list marks only
the caller's collections `voidable`), on the business day of the collection,
while that session is open and no REP binds the payment (409 otherwise); it
locks the payment, its client's and allocated invoices, then the reseller rows
(the same order; the allocated invoices are read before the transaction, since
a locking read of `payment_allocations` would gap-lock the inserts of
allocators that hold invoices it waits for, and a reallocation between that
read and the lock is a 409 `LOCK_CONTENTION` retry), reverses the client credit and the
allocations like a staff deletion (which reverses the commission of an
invoice it un-pays), cancels and soft-deletes the payment and
appends `collection_void` with the negated amount of the `collection` entry
(not the payment's current amount, which staff may have edited), so the pair
nets to zero. Staff `POST /payments/:id/restore` refuses (409) a payment that
is not completed, and a voided reseller collection in particular
(`PAYMENT_VOIDED_BY_RESELLER`): restoring re-credits the client and revives
the allocations. Closing the cash box
(`cashReconciliationService.closeSession`) records the count and the
variance and leaves the ledger alone; only org-level staff with
`reseller_ledger.manage` record cash handed in (`POST /resellers/:id/ledger`
deposit, never a payment, at most the cash on hand; a payout, at most what
the ISP owes it (minus a negative balance, phase 4); or a noted adjustment;
no other type, `bag_sealed` and the commission lines included, can be posted
by hand), which frees the limit. The ledger routes and a reseller's `credit_limit` are refused
to bound callers. A staff deletion or edit of a reseller-collected payment
does not touch the reseller ledger: the cash the reseller took is still owed
until a deposit or an adjustment says otherwise.

The money tie-out (`src/services/moneyTieOutService.js`, `/money-tieout`,
migration 037) follows that cash to the bank and ties a month together. It
owns two tables, `bank_accounts` (each with a purpose: client invoices,
General Public or any) and `cash_safe_movements` (a count, a bank deposit,
other cash in or out), and only reads the rest. Cash on its way to the bank at
a moment is the sum of four places, each read from the table that already
holds it: points (`reseller_ledger_entries` balances), sealed bags
(`cash_bags` not yet received), cashier drawers (the latest
`cash_reconciliation_sessions` row of each staff member: its count once
closed, since closing is a count and not a hand-in; opening plus cash taken
less confirmed pickups while open) and the safe. The safe is tracked from its
first count: confirmed pickups, received bags (their counted amount), ledger
`deposit` entries and other cash in, less bank deposits and other cash out,
plus each count's correction (counted less expected, stored on the count). A
count is a correction and not a new starting point because timestamps are
stored to the second, so the order of a count and another movement of the
same second cannot be known. The month's check is: cash recorded = bank
deposits + commissions kept + other cash out - other cash in + the change of
cash on its way - differences. The differences are the ones other tables
recorded (cashier opening and closing counts, bag counts, safe counts, ledger
adjustments and payouts); whatever they do not explain is reported as
`unexplained` and never absorbed. Collections are dated by `payment_date`
(income counts when the customer pays, not when the cash is deposited) and
split by how they are invoiced: a CFDI in the client's RFC, a stamped General
Public invoice, paid invoices still to enter one, part payments, and credit.

Who sees a staff cashier (`src/routes/cashReconciliation.js`) is decided by the
server, three ways. The company's admin (`req.user.role === 'admin'`, the same
test the review rules use) sees every person's cashiers and their whole
history. A supervisor (`cash_reconciliation.approve`) sees one line per person
(`GET /cash-reconciliation/staff`: what the drawer holds, live when open, the
last count when closed, and the reasons its dot is red), each person's open
cashier, and the counts that did not match and are not settled
(`/staff/:userId` with scope `supervisor`; `/sessions/:id` only for a session
that is `open`, `closed` or `disputed`). Anyone else sees the same of their own
cashiers only: nobody but the admin reads settled history, their own included,
because a list of past counts adds up to everything a person has taken in.
`GET /sessions` lists every session for the admin, and for anyone else their
own open cashier and counts not settled. A person the caller may not see answers 404, like a person
with no cashier. The frontend (`CashReconciliationList`, `CashierPersonPage`)
shows what it is sent and decides nothing.

Phase 3 (migration 005) moves the cash in numbered money bags
(`src/services/cashBagService.js`, the only writer of `cash_bags` and the
append-only `cash_bag_events`). The bag's status is a state machine checked
inside the transaction that holds the bag row (`FOR UPDATE`, status
re-checked, conditional `UPDATE`), and every change writes an event with the
actor: `in_stock` → `with_carrier` (staff hand a batch to a carrier for one
point, a top-level reseller assigned to that carrier, which sets
`reseller_id`; since migration 010 the point sees the bag at once) →
`at_reseller` (the carrier confirms the delivery, only at the bag's own point;
a bag with no point, taken back from one or handed over before 010, takes the
point it is dropped at) → `ready_for_pickup` (the point seals it with a
declared amount D, 0 < D ≤ cash on hand, from `at_reseller` or already from
`with_carrier`: typing the serial proves it holds the bag) → `in_transit` (the carrier picks it up by its serial at
that reseller) → `received` (staff count C); also `ready_for_pickup` →
`received` when the reseller brings it in, `void` from the three states
without money, `lost` from the two with money, `assign` (`in_stock` →
`at_reseller`, staff give bags straight to a top-level point with no carrier:
`POST /cash-bags/assign`), and the returns `with_carrier` → `in_stock` and
`at_reseller` → `with_carrier` (both clear the point; a bag at the point with
no carrier, given none to take it, goes back to `in_stock`). `received`, `void` and
`lost` are terminal; no transition takes a sealed bag back to an empty
state. Sealing posts, in the seal's transaction, a `bag_sealed` entry of −D
with `reseller_ledger_entries.cash_bag_id` and the sealing user, so the
balance and the cash on hand drop at once and the limit frees; receiving
posts only an `adjustment` of D − C when the count C differs (a short bag
raises the debt, an over bag lowers it; net −C over the bag's life). A bag
being received without a `bag_sealed` entry (sealed under migration 005;
migration 006 backfills the open ones) also gets the old `deposit` of −D, so
no bag is counted twice or never. A lost bag posts nothing: D left the
reseller's ledger at sealing, and the ISP absorbs the loss. Every transition whose bag has or
gets a reseller (handover, assign, drop-off, seal, pickup, receive, lost, and void or
return of an assigned bag) locks the reseller row first, then the bag (the order of
a collection), so a seal and a concurrent collection cannot both pass the
credit check, and two transitions of one bag cannot deadlock: the
`cash_bag_events` row and the drop-off's `reseller_id` check their foreign
key with a shared lock on the reseller row, which would otherwise be taken
after the bag. A bag that changed reseller between the read and the lock is
a 409 `BAG_CHANGED`. A carrier (`src/routes/carrierApp.js`,
`/api/v1/carrier-app`) sees only the top-level resellers of its
`carrier_reseller_assignments` and never an amount; a pickup of an unknown
serial, another reseller's or organization's bag, an unassigned reseller or a
bag that is not ready is the same 404, and a drop-off is all or nothing over
the carrier's own stock. Staff manage bags at `/api/v1/cash-bags`
(`src/routes/cashBags.js`), carriers at `/api/v1/carriers`
(`src/routes/carriers.js`; creating a carrier login also needs `users.create`
or `point_logins.create`, like a reseller login, and `GET /carriers/assignable-resellers` lists every
live top-level reseller for the assignment picker with `carriers.manage`
alone) and read a reseller's bags at
`GET /resellers/:id/bags`; all of them are org-level only (refused to
reseller-bound users and carriers). The 409 `CREDIT_LIMIT` of a collection
carries `empty_bags` so the app can ask the reseller to fill one, and a void
is refused (409 `CASH_SEALED_IN_BAG`) when the collection's cash is no longer
on hand (checked against the cash the reseller holds, its ledger without the
commission and payout lines, `resellerLedgerService.cashHeld`). Bag and
assignment user ids are primary-database `users.id` without a foreign key,
like `reseller_user_bindings.user_id`.

#### Reseller commissions (phase 4, migration 007)

A reseller earns `commission_rate` % of the **subtotal** (taxes excluded, in
the invoice currency, rounded to cents with `utils/money`) of every paid
invoice of a client it brought in (`clients.reseller_id`), whoever collected
the money (staff, a gateway, another reseller, the portal). The rate and the
account are those of the top-level reseller (the root of `parent_id`), also
for its sub-resellers' clients. Nothing is earned for a client without a live
reseller, a top-level rate of 0, a zero subtotal, an invoice in another
currency than the organization's, or an invoice whose `paid_at` is before the
go-live point: the per-organization `organization_settings` row
`reseller_commissions_since` (UTC, written by migration 007 for every existing
organization, not in the settings catalog), else, for an organization created
later, its `created_at`. An invoice without `paid_at` (an imported `paid` one)
never earns. `paid_at` is written only by the paid-status recomputes: the
invoice PUT/PATCH drop it from the body. There is no backfill; the phase 5 gap
sweep bounds itself by the same point. An invoice settled by credit notes, in
whole or in part, counts as paid and earns on its full subtotal.
The reseller keeps the commission from the cash it holds, so it is a line of
its ledger: `commission` (−amount) when the invoice becomes paid,
`commission_reversal` (+amount) when it stops being paid, each naming
`invoice_id` and `commission_id`, with `created_by` NULL (posted by the
system). A negative balance is what the ISP owes the reseller ("Te debemos");
`cash_on_hand` stays the balance, so the credit limit counts what the reseller
holds for the ISP, net of its commission. `reseller_commissions` has one row
per (reseller, invoice) (status `earned`/`reversed`, `base_amount`,
`earned_at`, `reversed_at`); paying an invoice again restores its row
(`reversed_at` cleared, rate and amount recomputed) and posts a new line.

`src/services/resellerCommissionService.js` is the only writer of
`reseller_commissions` and of the two commission lines.
`syncResellerCommission(exec, invoiceId, orgId)` runs inside the caller's
transaction and reconciles the commission with the invoice as it stands
(paid and nothing standing: earn or restore; not paid, deleted or about to be
deleted, and a standing row: reverse; otherwise nothing). It is idempotent:
the decision is read under row locks and every change is a conditional write
whose `affectedRows` says whether this call made it, and a stale snapshot that
misses a row hits the unique key and re-reads it. Every place that changes an
invoice's paid state calls it in its transaction:
`paymentAllocationService.finalizeIfFullyPaid` (every allocator: allocate,
allocate-auto, gateway reconcile, reseller collect, installments, group pay),
`billingService.refreshInvoicePaidStatus` when its UPDATE changed the row
(payment delete and restore, unapply and reallocate, now inside their
transactions, gateway refunds and lost disputes, reseller voids, adding an
invoice line; without a caller transaction it opens its own), the
credit-note recompute (`creditNoteApplicationService`, so issue, cancel,
delete, restore, re-point and SAT cancellation of an egreso),
`billingService.settleInvoiceTerminal` for every invoice voided or cancelled
at SAT, whatever status it read first (that read takes no lock, so a payment
can land before its UPDATE; its statements are not one transaction, so the
sync runs in one of its own and a failure is only logged, for the phase 5
sweep; re-settling runs it again), and the invoice crud hooks: a hand edit
(`afterUpdate`), a delete of an invoice paid by credit notes alone
(`beforeDelete`, `unpaid`) and a restore (`afterRestore`, which first
re-derives the paid status, since the delete released the notes, except for
an invoice marked paid outside the system, `paid_at` NULL, which stays
paid). The shared
recomputes mark an invoice paid only from `issued`, `sent` or `overdue`, so a
payment restore reviving allocations a void released cannot pay a void,
cancelled or draft invoice. A dispute that is not lost, and a refund to client
credit or as a credit note, leave the invoice paid and the commission standing.
`tests/resellerCommissions.test.js` fails on a new SQL writer of
`invoices.status` outside these.

Lock order, the same in every transaction that touches reseller money:
payment → invoices → reseller rows → commission row or cash bag. The engine
locks the invoice first (the caller already holds it). To earn, it finds the
commission row by a plain read and locks it by primary key (a locking read of
a missing key takes a gap lock, and two inserts into one gap deadlock; a row
the snapshot misses hits the unique key). To reverse, which inserts no
commission row, it share-locks the resellers it may book to (those of the
rows the snapshot shows and the client's commission reseller), then finds the
rows by a locking read: most un-pay paths fix their REPEATABLE READ snapshot
before they lock the invoice, and a plain read would miss a commission
committed in between. Reseller rows are taken only in share mode, which never
conflict with each other. A
writer of one reseller's own money (collection, void, deposit, payout,
adjustment, cash bag) takes that row FOR UPDATE; a collection and a void
lock their invoices before it and the commission owner in share mode in
ascending id order, and the others lock no invoice, so no transaction holds an
exclusive reseller lock while it waits for an invoice. Paths that settle
several invoices lock or update them all before the first sync
(`billingService.refreshAllThenSync`).

Staff read a reseller's commissions at `GET /resellers/:id/commissions`
(`reseller_commissions.view`; base, rate, amount, status, invoice; a summary
of earned, reversed and earned this month); the old per-row approve route is
gone. The reseller app's `/me` money adds `commission_rate` (the top-level
rate) and `commission_month` (standing commissions earned this business
month), and its `/ledger` rows name the invoice of a commission line. The
reseller portal dashboard counts revenue by `paid_at` this business month and
`pending_commission` as the standing commission its subtree's clients earned
this month.

#### Reseller statements and settlement (phase 5, migration 008)

A statement (`reseller_settlements`, `src/services/resellerSettlementService.js`)
closes a period of a top-level reseller's ledger. Its figures are never typed
in; they are rebuilt from `reseller_ledger_entries`: `opening_balance` is the
sum of the entries created before the period, `total_<type>` the sum of the
period's entries of each entry type (one column per type; a type without a
column makes generation fail rather than fall out of the closing), and
`closing_balance` = opening + every total. The period is business days of the
organization time zone, half-open on instants
(`businessDayStartUtc(period_start)` to `businessDayStartUtc(period_end + 1)`);
it must have ended before it is generated, and statements of one reseller
never overlap (a void one excepted). Ledger lines are always created now, so a
line posted later, such as a late commission reversal, falls in a later
period and an approved statement never changes; approving still recomputes in
its transaction and reports `recomputed` if a draft was stale.

Generating (or regenerating a draft) first runs the commission gap sweep
(`resellerCommissionService.sweepCommissionGaps`, also
`POST /resellers/:id/commissions/sweep`): two set-based reads find a paid live
invoice of the reseller's subtree, paid at or after the go-live point, with no
standing commission, and a standing commission of the reseller whose invoice
is no longer paid or is deleted; each is synced in its own short transaction
(at most 2000 per direction and run, `truncated` otherwise). It repairs what
the best-effort void and SAT-cancel sync left behind.

Status: draft (regenerate, discard to `void`), approved
(`reseller_settlements.approve`, frozen), settled. Settling an approved
statement with a bank reference posts the transfer that squares its closing
balance: a `deposit` of the closing when the reseller owed the ISP, a
`payout` of its absolute value when the ISP owed the reseller, nothing at 0;
the line is `settlement_entry_id`. The usual caps hold against the reseller's
current balance (a deposit at most its cash on hand, a payout at most what
the ISP owes); when the money already moved (bags, deposits or payouts since
the period), settling answers 409 `SETTLEMENT_EXCEEDS_BALANCE` and
`record_only` marks it settled without a line. Lock order: the reseller row
FOR UPDATE, then the statement row. The reseller app lists and prints the
approved and settled statements of its collecting reseller
(`/reseller-app/statements`, `reseller_app.statements`; a sub-reseller login
sees its parent's), never a draft; the PDF is
`src/services/resellerStatementPdf.js`.

#### Collector accounts (migration 011)

A collector ("Cobrador") is a top-level row of `resellers` with
`kind = 'collector'`: a point that only takes payments, with its own cash
limit, ledger, cash box, cash bags and statements, so every money path of a
reseller applies to it unchanged (`src/services/collectorService.js`). It
never owns clients, leads or sub-resellers: `POST /resellers` refuses a
collector with a parent or a commission and a collector as a parent
(`COLLECTOR_CANNOT_OWN`), `PUT` turns a reseller into one only when it owns
none (`COLLECTOR_HAS_CLIENTS`), and lead conversion never copies a collector
as a client's owner. In the reseller app `resellerApp.js` loads the bound
point's kind (`req.pointKind`) and a collector fence answers 403 to every
client, plan, lead, ticket and own-client Cobrar route whatever the group
holds; its lookup takes an exact client number only (never a phone), and
`/me` sends its cash and fees with `counts: null`. Its login is in the system
group `collector` (`reseller_app.cash`, `.collect`, `.bags`, `.statements`,
its passkeys); `reseller_app.cash` opens `/me`, the day's payments and
receipts, the cash box and the ledger. For each payment it earns its
`collection_fee_type` (`fixed` amount or `percent` of the amount, 2 decimals,
at most the amount): a `collection_fee` ledger line of −fee posted in the
collection's transaction after the reseller lock, reversed by a
`collection_fee_reversal` when the collection is voided. Both are non-cash
lines (`cashHeld` leaves them out, like commissions) and have statement
totals.

#### Reportar falla and the remote signing link (phase 5b, migration 009)

`src/routes/resellerAppSupport.js` (behind the reseller app's binding and
fence). A reported fault is an ordinary ticket of the ISP's queue with
`source = 'reseller'` and `tickets.reseller_id` (the reporting user's bound
reseller), inserted directly and announced with `emitTicketCreated` (staff
broadcast and webhooks; no customer message); a reseller may file at most 30
in 24 hours and lists only those of its subtree's clients.

A remote signing link (`document_signing_links`,
`src/services/documentSigningLinkService.js`) lets the customer of a new
installation in process read and sign its pending `signed_documents` on its
own device. The token is `<organization id>-<43 base64url characters>`: the
prefix selects the tenant database (`db.withTenantContext`), and only the
SHA-256 of the whole token is stored. Staff create one per service order
(`signed_documents.create`): email or SMS to the contact on file through the
message outbox (transactional, `sensitive`: the body is cleared after
delivery), or `copy`, which returns the URL once. A reseller asks the ISP for
its lead (`reseller_app.signup`) by email or SMS only and never receives the
URL. A new link revokes the order's live ones; links expire
(`SIGNING_LINK_TTL_HOURS`, default 72) and complete when nothing is pending.
The public routes (`/api/v1/public/signing/:token`, listed in
`src/middleware/v1DefaultDeny.js`, `publicLimiter`, no-store) show the
documents and sign one through `legalDocumentService.sign` with
`performedBy = null` (self-service capture) and `signingLinkId`, stored in
`signed_documents.signing_link_id` outside the evidence digest. Every
on-site rule still applies: the activation contract and the service
acknowledgment are signable only while the installation work order is in
progress, so the page shows them as waiting for the visit until then.
The token never reaches a log: `maskUrl` (`src/middleware/requestLogger.js`)
masks the path segment after `/firmar/`, `/api/v1/public/signing/` and
`/api/v1/portal/chat/`; both nginx configs log the request line and the
referer through maps that mask the same paths; and `/firmar` is served with
`Referrer-Policy: no-referrer` (also no-store, noindex), so the page's own
asset and API requests carry no Referer.

### RBAC resolution

Backend authorization is authoritative. `requirePermission` first enforces API
token scopes, then resolves the principal:

1. A validated installation operator or exact system super-admin principal can
   carry global organization access. API tokens never inherit this bypass.
2. For ordinary users, a live `users.group_id` is authoritative when that user
   may access the organization. An empty group permission set is a deliberate
   deny-all and must not fall through.
   The groups in `user_extra_groups` (migration 076) are read with it: their
   permissions are added to the main group's and never remove one. They count
   only on this path, beside a live main group. `users.group_id` alone still
   decides what kind of account it is, so `super_admin`, `carrier`, `collector`
   and `reseller_admin` can only be a main group, and an account whose main
   group is one of them holds no extra groups.
   What a group holds is still only its `role_permissions` rows. The simple
   editor (No access / See / Manage per area, plus switches) is a way of
   writing and reading those rows: `src/services/permissionAreas.js` maps
   every permission to an area and level, and a test fails when a new
   permission prefix is not mapped. Nothing consults areas at request time.
3. Without an authoritative group, an active `organization_users` membership
   role resolves through `roles` and `role_permissions`.
4. Legacy `users.role` is a compatibility fallback only for a user homed in the
   active organization.

There is no production-wide `users.role = 'admin'` permission bypass in
`src/middleware/rbac.js`. A narrow shortcut exists only for old query-only test
doubles. Do not design production behavior around that test compatibility path.

API tokens are always created with an explicit, non-empty scope list (full
access is `["*:write"]`); the API refuses a missing, empty or `null` list on
create and update, revocation is one-way (`POST /api-tokens/:id/revoke`), and
`token_hash` is never returned. `NULL` scopes remain the unrestricted sentinel
in the auth layer, but nothing can create them; an empty or invalid scope list
fails closed. A role is not expressible as a scope, so `requireRole` admits
only that sentinel — in practice role-gated admin routes (SSO configuration,
FireRelay nodes) refuse API tokens.
Installation-wide infrastructure (FireRelay node registry and tunnel commands,
backup settings, DR-drill status and runbook, system version) is gated on the install operator
(`src/services/installOperator.js`), never on a tenant admin/owner role.
GraphQL must maintain permission parity with equivalent
REST operations through `src/graphql/authz.js` and the field maps in
`src/graphql/index.js`: `FIELD_PERMISSIONS` guards root fields (FORBIDDEN on
denial) and `NESTED_FIELD_PERMISSIONS` guards every nested edge that crosses
into another resource (for example `Client.invoices` needs `invoices.view`).
A denied nested edge resolves to `[]`/`null` without an error so detail pages
keep the sections the caller may see. `authz.js` resolves principals exactly
like `requirePermission` (token scopes, global-access bypass never for API
tokens, permission set memoized per request); there is no `role === 'admin'`
shortcut. Billing-category tickets are hidden from `ticket`/`tickets` without
`tickets.view_billing`. A new type field that reaches another resource needs a
`NESTED_FIELD_PERMISSIONS` entry and a test in
`tests/graphqlNestedAuthz.test.js`.

Frontend route guards, navigation visibility, and `can(user, permission)` are
UX controls only. They must reflect backend grants so users do not see actions
that inevitably fail, but they never replace server-side authorization.

## Backend layers and persistence conventions

### Routes, validation, controllers, and services

- Routes compose middleware and handlers. Use a permission slug that is seeded
  and granted to every intended role.
- Every `/api/v1` route authenticates by default: `applyDefaultDeny`
  (`src/middleware/v1DefaultDeny.js`) puts `authenticate` in front of each
  route's handlers, except the reviewed `PUBLIC_V1_ROUTES` (sign-in, portal,
  provider webhooks, collectors). Route files still add `authenticate`,
  `orgScope` and `requirePermission` themselves.
  `tests/routeSecurityInventory.test.js` walks the route tree and fails on a
  route that lacks the organization scope or a permission guard without a
  reviewed reason, or a write that only a `*.view` permission guards. Custom
  guards are marked with `tagGuard` from `src/middleware/routeGuard.js` so the test
  can see them.
- Validation schemas live in `src/middleware/schemas/`. The custom `validate()`
  middleware validates declared fields and, on POST, PUT and PATCH, strips
  undeclared ones by default (TNA-38). The routes that predate this pass
  `{ strip: false }` explicitly; `tests/validateStripRatchet.test.js` keeps
  that list from growing.
- Every write route has a schema, and a create schema requires each NOT NULL
  column without a default unless the handler fills it (a parent id from the
  path, a generated number, a sealed secret). `tests/validatorSchemaParity.test.js`
  checks this against `schema.sql`, with the server-filled columns listed and
  reviewed there. Bad input is a 4xx: a missing row is `NotFoundError`, a
  provider refusal `PaymentGatewayError` (502), never a plain `Error`.
- `crudController` checks every foreign key a create or update writes against
  `req.orgId`, from the FOREIGN KEY constraints in `schema.sql`
  (`src/models/ownedForeignKeys.json`, regenerated with
  `node src/scripts/generate-owned-fks.js --write`). It runs after the route's
  own hooks; a route that checks a field itself sets `ownedRefs: { field: null }`.
  A target in `SHARED_TABLES` (NULL-organization defaults such as system
  message templates) is checked with `allowShared`. Hand-written writes use the
  same map or `ownedReferences(...)` after `validate()`.
- An action or delete on a path id answers 404 when its org-scoped statement
  matched no row (`affectedRows === 0`), never a 2xx; the real-database write
  sweep (`tests/integration/db/tenantIsolationSweep.test.js`) fails on either.
- `crudController.js` centralizes common list/get/create/update/delete behavior,
  audit logging, cache invalidation, serializers, hooks, and optional locked
  transactions. Use its extension points before forking a second CRUD pattern.
- Put multi-record invariants, external I/O, and reusable domain decisions in a
  service. Route handlers should remain transport-oriented.
- Stored credentials (`*_encrypted` columns) are written only by the server.
  Settings routes accept a write-only plaintext field (`secret_key`,
  `password`, ...) and seal it with `src/utils/sealSecrets.js`
  (`encryptStrict` in production); a client-sent `*_encrypted` key is a 422, a
  blank write-only field keeps the stored value, and responses expose only
  `has_*` booleans. Readers always go through `decrypt()`. The same applies
  to network credentials that are not named `*_encrypted` (`devices` and
  `discovery_scans.snmp_community`, `bandwidth_test_servers.auth_token`):
  sealed on write, redacted with `src/utils/secretRedaction.js`, decrypted by
  their one reader (snmpPoller). `nas.secret` is the exception: external
  FreeRADIUS reads it from the table, so it stays plaintext at rest, is
  redacted to `has_secret`, and only `GET /nas/:id/secret` with
  `radius.credentials.view` returns it.
- A sealed value is `vb1:<key id>:<iv>:<tag>:<ciphertext>`
  (`src/utils/encryption.js`). `ENCRYPTION_KEYS_PREVIOUS` keeps old keys for
  decryption only, and `src/scripts/rotate-encryption-key.js` re-seals every
  value an old key sealed, found by its prefix in any text or JSON column, so
  a new secret column needs no registration for rotation. Do not store a
  sealed value in a column the script cannot update (a generated column, a
  table without a primary key).
- Output encoding happens at the sink: React escapes text, the knowledge-base
  HTML sink uses DOMPurify, XML builders escape XML, and email templates escape
  interpolated HTML. Do not reintroduce blanket input-side HTML encoding.

### Models and SQL

Most models extend `src/models/BaseModel.js`:

- `fillable` is an allowlist for insert/update and silently omits unknown keys.
  List filters accept `fillable`, `filterableColumns`, `id` and
  `organization_id`; a service-managed `status` is listed in
  `filterableColumns`, never assumed (DB-06).
  `tests/modelSchemaContract.test.js` checks fillable, filterable,
  `hasOrgScope`, `softDelete` and `status` against `database/schema.sql`.
- `hasOrgScope` adds the `organization_id` predicate to every generic method,
  and an omitted or `null` organization throws instead of dropping it
  (TNB-34). An install-wide caller passes `BaseModel.UNSCOPED` explicitly
  (staff identities in `User`, for instance). A model's own helpers on an
  org-scoped model take `orgId` too; `tests/modelHelperOrgScope.test.js`
  lists the reviewed exceptions.
- `softDelete` adds `deleted_at` behavior. A row the runtime selects by a flag
  declares `deactivateOnDelete` (`{ is_active: 0 }`, `{ status: 'inactive' }`)
  so a delete also switches it off (DAL-14). Hand-written SQL on a softDelete
  table filters `<alias>.deleted_at`, or marks the query
  `/* includes deleted rows: <reason> */`; `tests/softDeleteRawSql.test.js`
  ratchets the existing unfiltered reads per file.
- generic list filters and sort fields are allowlisted.
- generic updates reject `organization_id`; tenant re-homing requires a
  separate, explicitly reviewed operation.

Child tables without their own `organization_id` (contacts, invoice/quote/
credit-note/factura-pública items, payment allocations, CFDI conceptos and
related documents, inventory stock, device-group members) are tenant-scoped
only through their parent. A child sub-route must load the parent with
`req.orgId` first and return 404 when it is not in the org, and its model
helper must take `orgId` and join the parent's `organization_id` (null-safe
`<=>` where that column is nullable). Helpers built this way call
`src/utils/requireOrgId.js` and throw when `orgId` is `undefined`. A line-item
POST takes its parent id from the URL only: `validate()` does not strip
undeclared keys, so a body parent id spread after the URL id overrides it.
Global (`organization_id IS NULL`) rows such as shared CPE profiles stay
readable through an explicit "own or NULL" lookup, never through an unscoped
one. `tests/childResourceOrgIsolation.test.js` covers these routes with two
organizations.

Many responses are direct `SELECT *` database rows. Database column names and
MySQL wire types are therefore part of the effective API contract. Verify them
in `database/schema.sql` or the migration rather than guessing aliases in the
frontend. MySQL booleans commonly return as `0`/`1`, and `DECIMAL` values return
as strings under the current mysql2 configuration; convert deliberately before
boolean logic, comparison, or arithmetic. `JSON` columns arrive already decoded
(objects and arrays), so never `JSON.parse` them directly: use
`parseJsonColumn` from `src/utils/jsonColumn.js`, which also accepts JSON text
from older rows and test doubles.

A client's headline balance is computed live by
`src/services/clientBalanceService.js` from invoices, payments, and
`issued`/`applied` credit notes. `client_balance_ledger` is the history behind
the Ledger tab, `GET /clients/:id/balance-ledger`, and the statement PDF, and
it must agree with the headline balance. Credit notes follow one invariant,
owned by `src/services/creditNoteLedgerService.js`: a note's net ledger credit
equals its total while it is `issued`/`applied` and not soft-deleted, and is
zero while it is `draft`, `cancelled`, or soft-deleted. Every write path
re-syncs the note to that target with the shared, net-aware
`syncCreditNoteLedger` helper on the same transaction that changes the note:
`PUT /credit-notes/:id` (issue posts the total, cancel appends a reversal, a
total change on a posted note appends the delta, a client change reverses the
credit on the previous client), `DELETE` (reversal), and restore (re-post) all
run inside the crudController row lock, so a concurrent duplicate posts
nothing; a note created already issued/applied and the refund path
(`refundRequestService`, `refund_method = credit_note`, in the transaction that
inserts the note) post at creation. A posted note cannot return to draft,
`cancelled` is terminal, and cancelling or deleting a note with a live CFDI de
Egreso is refused until the CFDI is cancelled. A billing adjustment
(`billingAdjustmentService.apply`) moves money only through these documents and
keeps which one it issued (`billing_adjustments.credit_note_id` /
`invoice_id`, migration 066):

- A credit issues a credit note born `issued`, at the invoice's own tax rate
  with the typed amount as the total, and posts its ledger credit and its
  application in the same transaction as the adjustment row. It is refused
  above what is still creditable on the invoice (the total minus the posted
  notes already against it) and on an invoice that is not issued.
- A credit on the account issues a standing note with no invoice.
- A charge issues a one-off invoice (`createOneOffInvoice`); no existing
  invoice is edited.
- When the credited invoice has a live CFDI de ingreso, the egreso is stamped
  after the commit through `creditNoteCfdiService.stampCreditNote`. A failure
  leaves the credit in place and is reported as pending; it is stamped again
  from the credit note. Organization settings decide this:
  `adjustment_stamp_egreso` (default true), `adjustment_stamp_write_off`
  (default false, for an issuer taxed on what it collects),
  `adjustment_egreso_forma_pago` (default `auto`: the invoice's own, else 15)
  and `outage_credit_bonus_percent` (default 20, used by the form's suggestion
  for time without service).
- Undoing an adjustment is cancelling the document it issued, under that
  document's own rules. The refund path still writes a plain record
  (`billingAdjustmentService.record`) beside the note it issues itself.

`POST /billing-adjustments` takes an invoice or the account balance as its
subject, checks that the client is in the organization and the invoice is that
client's, and also requires `credit_notes.create` for a credit or
`invoices.create` for a charge.

The install mode (see "Install mode" below) picks the PAC rows that stamp:
`production` rows on a live install, `sandbox` rows on a test install
(`cfdiService.orgPacEnvironment`). `organization_mx_profiles.pac_environment`
is no longer read or written. Each CFDI records the environment that stamped
it in `cfdi_documents.pac_environment`, and cancellation uses PAC rows of that
environment (CFD-13). A sandbox CFDI was never registered at SAT: it does not
block voiding its invoice and its UUID stays out of `/billing/tax-reports`.
`GET /pac-providers/environment` reports the derived environment and
`sandbox_vigente_count`.

A succeeded gateway capture is money like any other payment:
`paymentGatewayService.reconcilePayment` posts one `completed` `payments` row,
links it through `payment_transactions.payment_id` (set in the same transaction,
under the transaction row lock, which is also the idempotency guard), writes the
ledger credit with `billingService.recordPaymentCredit`, and allocates through
`paymentAllocationService.allocateAcrossInvoices`, the same waterfall as
`POST /payments/:id/allocate-auto`; reconnect, retry cancellation and REP
generation run after commit. A succeeded transaction with `payment_id IS NULL`
is unposted money: reconcile throws on failure (the webhook answers 500 and the
redelivered failed event is reprocessed) and the install-wide
`reconcile_gateway_payments` task sweeps the rest. Rows reconciled before
migration 472 carry a `payment_transaction` ledger credit and no payment, and
are skipped. Stripe webhooks use the HMAC signing secret; Conekta webhooks are
RSA-SHA256 verified against the webhook key's public key PEM. Ledger history is corrected by appending
compensating rows, not by editing old ones.

An invoice's open balance is its total minus live `payment_allocations` and
minus live `credit_note_applications` (`utils/invoiceBalance.creditAppliedSql`).
Every balance_due, paid-status refresh, suspension and retry calculation
subtracts both. A posted credit note with an `invoice_id` is applied to it, up
to what the invoice owes, by `creditNoteApplicationService.syncApplication`.
That runs on every note write and on SAT cancellation of its egreso, and a
voided, cancelled or deleted invoice releases it. The client balance counts
only a note's unapplied part. Invoices under an active payment plan
(`notUnderActivePlanSql`) are skipped by suspension and late fees.

Every allocation path runs in one transaction that locks the payment first,
then its invoices, with `paymentAllocationService.lockInvoicesForAllocation`
(a plain `SELECT id … FOR UPDATE`, ordered by id). The locks come before any
read that sums allocations. The over-allocation triggers and the balance
subqueries are non-locking reads, and the REPEATABLE READ snapshot is fixed by
the transaction's first such read. Summing before locking lets two concurrent
allocators both pass. A draft or live REP binds its payment: delete, unapply,
reallocate, status edits and staff refunds answer `PAYMENT_HAS_REP` until the
REP is cancelled (`repService.assertNoBindingRep`).

Only `paymentAllocationService.applyAllocation` inserts `payment_allocations`
rows (BIL-28; `tests/paymentAllocationWriters.test.js` fails on another
writer). It refuses an invoice of another organization, of another client
(except group billing, `anyClient`), in another currency, or not in
`PAYABLE_STATUSES`, and maps the guard triggers to 422 `OVER_ALLOCATION` and
`ALLOCATION_EXISTS`. Waterfalls without a selection pre-filter invoices with
`allocationRefusal`, so another currency stays unallocated credit.

`audit_logs.action` is a free VARCHAR. `src/utils/auditActions.categoryOf`
puts each action in a category (exact names, then prefixes such as
`cash_bag_`, `reseller_`, `cfdi_`); `GET /audit-logs/actions` lists the
actions of a scope with counts and categories for the audit page filter, and
`GET /audit-logs?category=` filters by all of a category's actions
(`idx_audit_logs_org_action`, migration 013). `tests/loginSecurity.test.js`
fails when a literal action written in `src/` has no category.

A payment's unallocated remainder is the client's credit, and since migration
012 it pays the client's payable invoices on its own
(`src/services/clientCreditService.applyCredit`): its payments with a
remainder, oldest first, each run the allocate-auto waterfall in the
payment's currency, in one transaction that locks the payments (ascending id)
and then the client's invoices; reconnect and REP run after commit. It runs
right after the monthly run creates an invoice and before that invoice is
emailed or stamped (`invoiceCfdiService` stamps a covered invoice PUE, so no
REP), after `POST /invoices` (issued) and `POST /invoices/generate`, after a
one-off invoice on its own transaction, and in `sweepOrg` at the start of
`runAutoSuspend`. `invoices.apply_client_credit = 0` (staff unticked "Use the
customer's credit", `apply_credit: false`) keeps an invoice out of every
automatic step. A payment can be made ahead with no invoice: a reseller or
collector collection larger than what is owed (or for a client who owes
nothing) returns and prints the `credit`, and
`checkoutService.createAdvanceCheckout` (`POST /portal/payments/advance`)
opens a gateway checkout with `invoice_id` NULL, which `reconcilePayment`
allocates FIFO and leaves the rest as credit.

`pnpm run sql:check` statically checks resolvable SQL in `src/` against
`database/schema.sql`, including table/column names, ENUM values, and writes to
generated columns. Dynamic SQL is reported as skipped. The exception lists in
the checker are a ratchet: shrink them when fixing a gap and never add an entry
without a specific explanation.

`privacyNoticeService.getNotice` archives each distinct notice text the first
time it is served in `privacy_notice_versions` (one row per organization and
SHA-256; never updated) and returns its `versionId`. Portal and signed-handoff
consents store that id with the version and hash, and the portal accept
endpoint takes the displayed `version` and `hash` and answers 409
`PRIVACY_NOTICE_CHANGED` when they are no longer what is served (REG-11). An
organization that edits its own notice text must change
`privacy_notice_version` in the same update.

### Scheduled and asynchronous work

The scheduler reads `scheduled_tasks`, but executable task names must also be
registered in the `switch` in `src/services/taskRunner.js`. Every scheduler
process re-syncs its cron handles from the table each minute, and the
`/scheduled-tasks` API reloads its own process at once, so a created, edited,
disabled or deleted row needs no restart; the BullMQ worker skips a queued job
whose row was disabled or deleted. A seed row without a
cron expression, dispatcher case, scope classification, and dispatch test is a
dead feature. `tests/scheduledTaskSeedContract.test.js` replays the seeds from
the migrations and from `schema.sql`: both must seed the same rows, every row
needs a dispatcher case, and a task whose case is a `{ deferred: true }` stub
must be seeded disabled (migration 506); enable it in the migration that
implements it. Keep global versus organization-scoped execution explicit.
A seeded install-wide row runs with `organizationId = null`; a handler that
binds `organization_id = ?` must then be fanned out with
`forEachActiveOrganization` (`src/services/organizationFanOut.js`) — it reads
the org list on the primary, enters each isolated tenant's context, isolates
per-org failures and throws only when every org failed. Passing NULL straight
through matches nothing and records a successful no-op.

Handlers that already cover every organization of one database when given
`organizationId = null` (invoicing, suspension, autopay, payment retries,
ticket automation, CSD/SLA checks, scheduled reports, SNMP polling, RADIUS
sync, NAS health, speed windows, duplicate-session kicks, certificate and
maintenance-window expiry, rollover, low stock, retention checks, network
health snapshots) run through `forEachDatabaseScope` instead: once on the primary, where `orgScopeFilter()`
excludes the stale primary rows of isolated organizations, then once inside each
isolated organization's database. Use `orgScopeFilter(column, organizationId)`
for the organization predicate in such handlers; a hand-written
`organizationId ? 'AND x = ?' : ''` processes isolated organizations' stale
primary copies. A task row owned by one organization runs inside that
organization's database (`runTask` enters it). Backups (`database_backup`)
still dump the primary database only.

Redis-backed caching and BullMQ workers are optional. Code must preserve the
documented no-Redis fallback unless a deployment requirement is intentionally
changed. Some tasks use MySQL locks or row locks for cross-process exclusion;
do not replace those with process-local state.

Retention keeps connection logs, accounting events, daily usage, CGNAT
bindings and binding events covered by an active `preservation_holds` row
(REG-06, `src/services/preservationHoldService.js`): same organization, a
matching client, contract, username or IP, and an overlapping UTC range. A hold
belongs to one government request or one DSAR (whose legal hold places one).
`tests/test_preservation_holds.sql` runs the connection-log predicate in MySQL.

Calendar days are business days (BIL-34): `src/utils/businessDate.js` gives
the day in `BUSINESS_TIMEZONE` (default `America/Mexico_City`). Containers and
MySQL sessions run in UTC, so never write `CURDATE()`, `CURRENT_DATE`, a
`NOW()` comparison against a DATE, or `new Date().toISOString().slice(0, 10)`
for a business date: pass `businessToday()` as a parameter, or inline
`sqlBusinessToday()`. Models list their today-defaulted DATE columns in
`businessDateColumns`, which `BaseModel.create` fills. Cron expressions run in
the business zone. Timestamps, usage and accounting days, and the analytics
snapshot windows stay UTC.

With `REDIS_URL` set, more than one app replica may run (SEC-24): the per-IP
rate limiters count in Redis (`CacheStore`, prefix `rl_ip_<name>:`), and SSE,
browser WebSocket and GraphQL subscription events go through
`src/services/realtimeBus.js`, which delivers locally and relays over the
`vigabss:realtime` Redis channel to every other process, the worker included.
Publish through `events.broadcast` or `pubsub.publish`, never to a local client
set directly. FireRelay agent tunnels remain per process.

Bulk subscriber work runs as a batch job, never inside the request (TNA-41):
`automationService.createBatchJob` persists one `batch_job_items` row per
target and queues a `batch-job` job (`POST /batch-jobs` and `/bulk/suspend`
answer 202). `processBatchJob` holds the job's advisory lock
(`src/utils/advisoryLock.js`), claims each item as `processing` before its
operation, and records an item found still `processing` as a failure instead
of running it twice; `resumeBatchJobs` queues unfinished jobs at startup.
`send_email` and `send_sms` queue one `message_outbox` row per item (dedupe key
`batch_job_item:<org>:<item>`), and an item the client's preferences block is
`skipped`; `rate_limit`, `send_notification`, `apply_tag` and `remove_tag` have
no implementation and are refused (501) before a job is stored. CSV imports
still run in the request. A provisioning pipeline's `assign_ip` stage keeps the
contract's active `ip_assignments` row or allocates from the request's
`ip_pool_id` through `poolAssignmentService.assignNextFreeIp`; with neither it
is `skipped`. `configure_device` and `send_notification` stages remain
unimplemented and are recorded `skipped`.

The FUP throttle is state on the contract, like a soft suspension:
`contracts.fup_throttled_month` names the billing month a contract is throttled
for (migration 519). `check_fup_thresholds` (`fupService.checkFupThresholds`,
every organization) throttles an active contract once its complete-day usage
this business month reaches the plan's FUP threshold (`fup_threshold_gb`, else
`fup_threshold_percent` of `data_cap_gb`, else the cap) plus purchased packs and
rollover, and restores the plan rate when the month ends or a pack lifts it
back under. Setting and clearing the column are conditional UPDATEs, so each
contract is throttled and logged once per month. Both RADIUS paths serve the
FUP rate while the column names the current month
(`radiusAttributeService.effectiveThrottle`; a soft suspension's throttle wins),
speed-window transitions skip throttled contracts, and the CoA carries the
vendor rate attributes. `convert_expired_trials` was removed: invoices price
the trial window themselves (`billingService.isContractInTrial`).

A plan change is not done when `contracts.plan_id` is written: call
`contractPlanChangeService.pushPlanChange` after it commits. It rewrites the
contract's FreeRADIUS rows and sends the live session a CoA at the rate now in
force (the new plan's, with any speed window, unless a soft suspension or FUP
throttle applies). PUT/PATCH `/contracts/:id`, an approved portal plan change
and batch `change_plan` all call it; the batch also goes through
`contractUpdateGuard.updateContractWithActivationGuard`, like the PUT.

Each of those paths also bills the rest of an already-invoiced period at the
new price (`planChangeProrationService.prorate`, in the change's transaction):
a one-off invoice for an upgrade, an issued credit note for a downgrade. Staff
and batch changes take `prorate: false` for a courtesy change or a correction;
a contract with a `price_override` pays the same whatever its plan, so it is
never prorated.

Automation rules (`src/services/automationActions.js`, ASY-36) run on every
business event: a `*` listener on `eventBus` evaluates the organization's
enabled rules whose `trigger_event` matches (the set of trigger events is
cached per organization for a minute and dropped when a rule is saved).
`create_ticket`, `suspend_contract` and `send_notification` (outbox email or
SMS) are the only actions; saving a rule with any other `action_type` is 422,
and an action with nothing to act on is recorded `skipped`, never `success`.
The client, contract and invoice come from the event payload and are checked
against the organization. An event raised while a rule's action runs
(`AsyncLocalStorage` scope) runs no rules, so rules cannot loop.
Remediation rules (`remediation_evaluation`) send `reboot` / `reboot_device`
to the breaching device through its driver config
(`routerDriverService.dispatchCommand`), recording `success` or `failure`;
any other action, or a device without a driver that can reboot it, is
`not_dispatched`.

Every scheduled task run goes through `taskRunner.executeScheduledTask(task,
via)` (ASY-28), from the inline cron path (`via = 'cron'`), the BullMQ
`scheduled-task` worker (`'worker'`) and a manual run (`'manual'`). It records
the row's `last_status`, `last_error` and `last_duration_ms`, a
`scheduled_task_runs` history row and the `scheduled_task_runs_total` and
`scheduled_task_duration_seconds` metrics, a throw included. Both the inline
path and the worker hold the task's MySQL advisory lock
(`scheduler.runExclusive`) for the whole run, so a run never overlaps the
previous one; the worker records a refused overlap as skipped. On shutdown the
app waits for inline runs (`scheduler.drain`) before closing the database.

Outgoing messages go through `src/services/messageOutbox.js` (ASY-33):
`enqueue()` writes a `message_outbox` row (optionally inside the caller's
transaction), and the `message_outbox` task, or with Redis a `message-outbox`
job, delivers it. A row is claimed before any I/O and set to `sending` just
before the provider call; a stale claim is requeued, a stale `sending` becomes
`outcome_unknown`. Failures that provably sent nothing retry with backoff
(1, 5, 15, 60, 240 minutes) up to `max_attempts`; email also retries after a
timeout, SMS and WhatsApp do not. Consent and the organization state are
checked at enqueue and again by the transport before the call; a block is
`skipped`. Each organization has a per-minute budget per channel
(`OUTBOX_RATE_<CHANNEL>_PER_MINUTE`). Staff see and retry or cancel messages at
`/message-outbox`; retrying `outcome_unknown` needs
`confirm_possible_duplicate`. A producer with its own ledger registers
`onOutcome(source_type, fn)` in `src/services/outboxOutcomeHandlers.js`, which
the outbox loads in whichever process delivers. Send through the outbox
(`enqueue`, `queueEmail`, `smsTransport.queueSms`), or `sendNow` /
`sendEmailNow` when a person waits for the result (it delivers in the request;
a retryable failure stays queued). A message that carries a secret (reset
link, code, password) is `sensitive`: its body is hidden from the API, cleared
once final, and not retryable by staff. `emailTransport.sendEmail` and
`smsTransport.sendSms` are the outbox's adapters. Campaigns keep their own
ledger: `campaign_send` claims each `campaign_messages` row and enqueues it in
one transaction (`failed` + "Queued in the message outbox" is the in-flight
state), the outbox outcome sets its final state and the campaign counters, an
unknown outcome keeps the marker that blocks a duplicate redispatch, and
cancelling or deleting a campaign withdraws its still-queued messages
(`cancelQueuedBySource`). Provider reports reach the client through
`POST /communication/delivery-webhook` and `deliveryFeedbackService`
(migration 512): a hard bounce adds a `client_contact_suppressions` row for
the contact epoch the message went to, which the communication check refuses
for every class until the address changes; a complaint withdraws marketing
consent for the channel; an SMS STOP is a do-not-contact opt-out.
`tests/outboxOnlySender.test.js`
lists the only other direct callers (the SMTP settings test send and SNMP trap
forwarding, which has its own durable queue).

Business events (`invoice.created`, `payment.received`, `contract.suspended` /
`.restored`, `suspension.warning`, `ticket.created`, `maintenance.scheduled`)
are emitted through `src/services/businessEvents.js` once the write commits;
`src/services/notificationHooks.js` turns them into webhooks, SSE and, where
the emitter supplies a `client`, subscriber messages. A new path that creates
one of these records must call the matching helper.

### SNMP polling and metric history

SNMP polling is profile-driven but deliberately not auto-matched at runtime.
Only devices with `snmp_enabled = TRUE`, an address, and an explicit
`devices.snmp_profile_id` enter the polling loop. `snmp_profile_oids` maps each
active scalar, table, or averaged-table object to an allowlisted
`snmp_metrics` column. IF-X-MIB Counter64 values arrive from `net-snmp` as
big-endian buffers; the poller converts only values that remain exactly
representable as JavaScript integers and records a gap rather than an
imprecise counter otherwise. Where a profile names the 32-bit
`ifInOctets`/`ifOutOctets`, the poller walks the 64-bit column first and keeps
the 32-bit value only for an interface that has no other (SNMPv1 devices never
have one). Rate calculations leave out a step across 2^32, which is what the
change of width looks like in stored history. MikroTik values that stay silent
under the profile's entries are filled from RouterOS 7's gauge and wifi
registration tables (`fillMikrotikGaps`). The poll loop is install-wide, but a
`device_polling_configs` row applies only to devices of its own organization
(`organization_id <=>` the device's; type-level rows prefer the device's org,
then an install-wide NULL-org row), and its `device_id` must belong to
`req.orgId` on create/update.

Devices are polled through `runWithConcurrency` (`src/utils/concurrency.js`):
`SNMP_POLL_CONCURRENCY` devices are in flight at once, each in its own slot,
and a result is recorded as soon as it is known. Do not go back to awaiting
fixed batches: a batch ends only when its slowest device does, so one device
that does not answer stalls the rest of the cycle for its timeout. An
interval counts from the start of the minute a device was last read
(`isDue`), because the scheduler ticks on full minutes: counting from when the
answer arrived skips every other tick of a one-minute device. The
interval-aware poller applies a config's `timeout_ms` and `retries` to the
device's session; `bulk_get_enabled` and `max_repetitions` are stored but not
yet applied.

The metric pipeline is:

```text
assigned device + profile OIDs
          |
      SNMP poller
          |
    snmp_metrics (raw)
          |
   1hr -> 1day -> 1month rollups
          |
history API/UI and tenant-scoped alert evaluation
```

Raw, hourly, and daily history expose the same canonical RF keys
(`signal_strength`, `noise_floor_dbm`, `air_util_pct`, `gps_sync_status`,
`snr_db`, `ccq_pct`, `tx_rate_mbps`, and `rx_rate_mbps`); unavailable vendor
objects remain `NULL`. Rollup procedures must populate every matching
avg/min/max column, including `if_oper_status`, at all three tiers. Alert SQL
must join raw metrics to the owning device and bind `organization_id`; a
device-less rule is organization-wide, never installation-wide. The global
five-minute alert task fans out over active shared-database organizations and
enters each isolated tenant database explicitly; it must never query rules with
`organization_id = NULL` and report a false-success no-op.

### An address belongs to one organization

`address_claims` (primary database only, for every organization) says who has
each address range; `addressRegistryService` is its only writer. The first
organization to register a range holds it. Ranges of one organization may
contain each other; held ranges of two organizations never overlap.

- `Device`, `IpPool` and `Nas` extend `holdsAddresses(BaseModel, source)`, which
  wraps create, update and restore in `guard()`: check, write and register under
  one advisory lock, or `409 ADDRESS_IN_USE`. A raw `INSERT` or `UPDATE` of an
  address must call `guard()` itself (see `importController`,
  `wgProvisioningService.confirmRoutes`). Do not call `guard()` inside
  `guard()`: the lock is not re-entrant.
- The refusal never says who has the address.
- A device with a client or contract is customer equipment and is neither
  registered nor refused. A customer's fixed address is checked in
  `assertIpAvailable`, and nobody else can register a range that contains one.
- `reconcile()` runs at start and with `check_pool_utilization`. It registers
  records that have no claim, oldest first, and drops claims without a record.
  It never changes a record: a range someone else holds becomes `duplicate`.
- The install operator can release a range (`released`). The records inside are
  kept and stay in use on the network, without holding the addresses.
- A new kind of record that uses addresses belongs in `SOURCES`.

### SNMP traps: whose trap is it

One receiver takes the traps of every organization.
`tenantDeviceResolverService` gives a trap to the organization that holds its
source address. An address nobody holds (customer equipment) can be in several
organizations; there the trap's own credential decides, and if that does not
leave exactly one device the trap is dropped, never guessed.

- The receiver gives net-snmp only the sending address's credentials before
  each datagram (`checkEachSourceAlone`), so one organization's SNMPv3 user
  name cannot disturb another's.
- The same decision is made again, with locks, in the transaction that stores
  the trap. A delivery then checks that the trap is still its device's
  (`expected`), not that the address is still unique.
- An organization with an isolated database has no traps: they are stored in
  the primary. `readinessFor(schema, organizationId)` answers per organization;
  do not gate the installation on one of them.

### Device configuration backup and templates

On-demand `POST /device-config-backups/pull` loads the device with
`organization_id <=> req.orgId` before any RouterOS session is opened through a
FireRelay agent. Device logins, for that pull and for the nightly
`config_backup_pull` task, come only from `deviceCredentialService`, inside the
device's own organization and in this order: credentials typed into the
request, an active driver config bound to the device, the NAS row at the
device's address (RouterOS only), the organization's default driver config
(`device_id IS NULL`), then explicit job params. No install-wide device login
exists; a device with no stored login is refused (422) or, nightly, counted in
`no_credentials` and not contacted.

Vendor I/O goes through the driver registry in `src/services/drivers/`: a
driver is `{ vendor, protocols, toConnection, test, commands }`, and only
MikroTik has one. A vendor without a driver records `not_dispatched` or
`not_implemented`, never success. `tests/deviceDrivers.test.js` holds every
registered driver to that contract and requires every command to call a real
function of the unmocked transport module.

### Network jobs

A network job the API accepts is either executed or refused; it is never
stored to sit `pending` (NET-26). Executed jobs are a durable row plus a queued
job (`discovery-scan`, `ap-command`) that holds an advisory lock per row, and
start-up queues unfinished rows again (`resumeDiscoveryScans`,
`resumeApCommands`), like batch jobs:

- discovery scans expand their ranges through the management-target guard
  (at most 4096 addresses), probe each host's SNMP system group with bounded
  concurrency, and write `discovery_results` for responders that are not
  already devices; a scan can be cancelled;
- AP commands: only `reboot` runs, through the device's driver config; radio
  commands and future schedules are 501, a device without a capable driver 422;
- CPE firmware campaigns are launched explicitly
  (`POST /cpe-management/firmware-campaigns/:id/launch`) and queue one CWMP
  `download` task per targeted CPE (`parameters._campaignId`); every path that
  settles a CPE task recounts the campaign;
- ONU reboot, ONU firmware jobs and ONU port migrations are 501
  (`ONU_ACTION_NOT_IMPLEMENTED`) until an OLT driver exists.

The executor owns these rows' status and progress columns; create and update
routes drop them from the body.

`POST /config-templates/:id/deploy` binds both template and device to
`req.orgId`. No config-push mechanism exists (no RouterOS import/apply handler,
FireRelay command, or driver command), so a deploy renders the template, records
`config_deployment_records.status = 'pending'` with no `deployed_at`, and
returns `push_performed: false` plus `rendered_config` for manual application.
Do not record `success` until a real push reports per-step device results.

## REST/OpenAPI contract

The REST contract has a manual source and two generated consumers:

```text
Express route + request schema
          |
src/utils/openapi.js          (hand-written path/operation definitions)
          |
pnpm run openapi
          |
docs/openapi.json             (committed artifact)
          |
frontend: pnpm run gen:api
          |
frontend/src/api/schema.d.ts  (generated TypeScript types)
```

`pnpm run spec:check` only proves that `docs/openapi.json` matches the OpenAPI
generator. It cannot discover that an Express route was omitted from the
generator, so reviewers must compare changed routes to the spec manually.

`gen:api` runs with `--empty-objects-unknown`, so a response documented only as
`{ type: 'object' }` is typed `unknown` and a page narrows it (`unwrapList`,
`unwrapData` in `frontend/src/api/envelope.ts`, or a cast of `res.data`).
Document a missing path or query parameter in `src/utils/openapi.js` rather
than casting the call `as never`: `src/test/apiContract.test.ts` checks every
literal path against the spec, and `src/test/asNeverRatchet.test.ts` keeps any
file from adding an `as never` or `as unknown as` (FE-23).

A response that sends whole table rows can be typed from `database/schema.sql`
with `tableRowSchema(table)` (`src/utils/tableRowSchema.js`): DECIMAL columns
are strings (mysql2's default), dates are ISO strings, NULL-able columns may be
null, every column is required and joined fields are allowed. The invoice,
payment, credit note, ticket and contract reads use it; pages take the row
types from `frontend/src/api/rows.ts` instead of restating the columns.

Display helpers are shared: `components/ui/StatusBadge` (a page passes its
status colour map), `lib/money`'s `formatMoney` and `lib/dates`'
`formatDate` (calendar dates never shift a day). `src/test/sharedHelpers.test.ts`
keeps new pages from declaring their own StatusBadge or money formatter. A
staff reseller picker or filter takes its options from
`pages/resellers/resellerOptions.tsx` (`useResellerOptions`: every page of
`GET /resellers`, whose server cap is 100 rows, up to 5,000 with a notice past
that), never from a single `?limit=100` page; the reseller and carrier apps
never call `/resellers`.

Prefer the typed `api.GET/POST/PUT/PATCH/DELETE(...)` client from
`frontend/src/api/client.ts`. Use `authedFetch` when raw response bodies,
downloads, GraphQL, or a path not expressible through the generated client make
it necessary; it preserves token attachment, cookies, CSRF headers, refresh,
and one retry. Do not use bare `fetch` for an authenticated API call.

Some legacy pages still implement a local `apiFetch` and read old
`localStorage` token/organization keys that the current auth context no longer
owns. This is existing migration debt, not precedent. When touching one of
those callers, prefer the shared typed client or `authedFetch` and verify reload,
cookie-auth, CSRF, refresh, and active-organization behavior.

## Frontend architecture

The React/Vite application contains separate authentication contexts and route
trees for staff and subscriber users:

- `AuthContext` + `PrivateRoute` protect staff/admin operations.
- `PortalAuthContext` + `PortalRoute` protect the subscriber portal.
- Customer-facing pages (the portal under `/portal` and the contract signing
  link `/firmar/:token`) never show the software's name, version or logo. The
  server sends those addresses the page with a neutral title and icon
  (`neutralHead` in `src/middleware/staticAssets.js`), and the page then shows
  the company's name and logo (`usePortalTabTitle`, `usePortalTabIcon`). The
  logo is one PNG, JPEG or WebP per organization, uploaded on the organization
  screen and stored under `storage/organizations/logos` with a `files` row in
  the primary database (`src/services/organizationLogoService.js`). Before
  sign-in the company is known only when the installation has exactly one
  active organization (`GET /portal/brand`).
- The reseller app (`/punto`, `frontend/src/pages/punto/`) is for staff
  accounts with a `reseller_binding` (from `/auth/me`). `PuntoRoute` guards it
  and sends unbound users to `/`; `PrivateRoute` sends a bound user from every
  staff route to `/punto`. `PuntoLayout` is separate from the staff `Layout`
  and calls only `/auth/*` and `/reseller-app/*`, which the reseller fence
  allows. It shows a no-access notice without `reseller_app.use` and hides
  the sign-up without `reseller_app.signup`. Its tabs are Inicio (with the
  cash position from `/reseller-app/me`'s `money`), Cobrar, Clientes, Nuevo
  and Mi caja; Prospectos is reached from Inicio and Clientes. Cobrar
  (`/punto/cobrar`, also `?cliente=<id>` from a client's page) needs
  `reseller_app.collect` and sends one `Idempotency-Key` per attempt; the
  receipt (`/punto/recibo/:id`) prints at 58 mm and shares a wa.me text; Mi
  caja (`/punto/caja`) lists the day's collections (voidable as the server's
  `voidable` says), closes the cash box and shows the ledger. The server's
  refusal codes (`CREDIT_LIMIT`, `COLLECT_TOKEN_*`, the void codes) are shown
  as translated text. Inicio also shows the commission of the month from
  `/me`'s `money` (hidden for a rate of 0), and Inicio and Mi caja say "Te
  debemos" with the amount instead of "Debes entregar" when the balance is
  negative; Mi caja names the invoice of a commission line. Staff see a
  reseller's cash ledger in the reseller page's Movimientos tab
  (`reseller_ledger.view`; deposits, payouts and adjustments need
  `reseller_ledger.manage`, and the payout form shows and enforces what the
  ISP owes; commission lines link their invoice with `invoices.view`), its
  commissions in the Comisiones tab (`reseller_commissions.view`, top-level
  resellers only, read only), and a reseller badge and `?reseller_id=`
  filter on the payments list. Mis bolsas (`/punto/bolsas`, reached from
  Inicio's "Mis bolsas" card and from Mi caja, not a bottom tab; needs
  `reseller_app.bags`) lists the bags from `/reseller-app/bags` and seals an
  empty one with a declared amount (`BAG_AMOUNT_EXCEEDS_CASH` shown as
  text); Cobrar's `CREDIT_LIMIT` refusal links there when `empty_bags > 0`.
- The carrier app (`/ruta`, `frontend/src/pages/ruta/`) is for accounts in
  the system `carrier` group (`carrier: true` from `/auth/me`, read by
  `auth/carrier.ts`). `RutaRoute` guards it (a bound user goes to `/punto`,
  anyone else to `/`); `PrivateRoute` and `PuntoRoute` send a carrier to
  `/ruta`. `RutaLayout` calls only `/auth/*` and `/carrier-app/*`, which the
  carrier fence allows, and never shows an amount. Screens: Inicio (assigned
  resellers), Recoger (`/ruta/recoger`), Entregar (`/ruta/entregar`, both
  `carrier_app.pickup`) and Mis bolsas (`/ruta/mis-bolsas`). Serials are
  typed, or scanned with `components/SerialScanInput.tsx` when the browser
  has `BarcodeDetector`. Staff manage bags and carriers on the Bolsas de
  efectivo page (`/cash-bags`, `frontend/src/pages/cashBags/`;
  `cash_bags.view`, its Transportistas tab `carriers.manage`), in the
  reseller page's Bolsas tab, and set a reseller's address and coordinates
  (for the carrier) in the reseller form; an edit sends a cleared address,
  city or coordinate pair as null and `PUT /resellers/:id` clears it (an
  absent field is kept).
- Field mode (`/campo`, `frontend/src/pages/campo/`) is the staff console on a
  phone, for technicians. It is not a fenced app: it uses the staff login,
  `PrivateRoute` and the ordinary staff endpoints with their permissions, in
  its own shell (`CampoLayout`, the `/punto` phone styles) and is listed in
  the Field Ops menu. There is no offline mode and no native app:
  `ConnectionBanner` shows while the browser reports no connection, and a
  save that gets no answer is reported as not saved. Screens: Mis trabajos
  (`/campo`: `GET /work-orders?assigned_to=me&open=true`) and one visit
  (`/campo/trabajo/:id`: call and map links, Start, Complete with notes and,
  for an installation tied to a contract, the acceptance reading).
  `PATCH /work-orders/:id` stamps `started_at` / `completed_at` on a start or
  a finish that states no time.
  A visit also lists what its client holds (`GET /assets?held_by_client_id=`,
  take back with a second tap) and its photos (`/work-orders/:id/attachments`,
  added from the phone camera). A new installation (an `installation` visit
  whose contract is the one of its `new_install` service order) also shows its
  steps (`CampoInstall.tsx`): start, client signatures (the shared
  `components/SignDocumentModal.tsx`), the test line and the technician's
  speed test (`test-window/start|complete|end`, or `commissioning-test` for a
  static or dual service), complete, and activate
  (`POST /service-orders/:id/complete`). The card reads
  `GET /work-orders/:id/installation` (`fieldInstallService.status`), which
  reports each step and what the caller may do and enforces nothing: every
  step is still checked where it is saved. Complete stays off until the speed
  test is recorded, the test line is off and no document blocks completion.
  A PPPoE result can also be typed in without the test line
  (`POST /work-orders/:id/commissioning-test/manual`, a reason required, a
  screenshot from the visit's attachments optional; the shared
  `components/ManualSpeedTest.tsx` on the contract page and in field mode). It
  is stored as `speed_tests.entry_method = 'manual'` with
  `review_status = 'pending'` (migration 073) and satisfies the same gates as a
  measured one, so activation is not held back. Holders of
  `speed_tests.approve` (admin, manager) see it under the top bar's warning
  icon and on the Speed Tests page (`GET /speed-tests/manual-reviews`,
  `manualSpeedTestService`): one approval clears it for everyone; rejecting
  opens a `maintenance` work order for a measured test, and the result stays
  listed until that work order is completed or someone approves it after all.
  Activation from the phone uses `installations.activate` (migration 067;
  admin, manager, technician): it completes a `new_install` order only for the
  technician assigned to its newest installation visit, where
  `contracts.update` completes any. Raising the installation invoice still
  needs `invoices.create`, with one exception: `service_orders.installation_fee`
  (migration 068) is the charge the office agreed for the order, and whoever
  activates invoices exactly that amount. Any other amount, and skipping an
  agreed charge, needs `invoices.create`, and so does setting the column
  (`requireFeeAuthority` on the service-order create and update routes). The
  rule lives in `POST /service-orders/:id/complete`; the contract page's
  activation needs `contracts.update` and is unchanged. Stock on a visit (`CampoJobStock.tsx`): a visit
  with a contract lists the serial-tracked units on it
  (`GET /cpe-management/devices?contract_id=`) and installs one more found by
  the exact serial on its label, typed or read with the camera
  (`useCameraCode`; `?lifecycle_state=in_stock&serial_number=`,
  then `POST /cpe-management/devices/install`, rented or sold); every visit
  records materials used (`/work-orders/:id/materials`); a `pickup` visit
  lists the rented units to collect and records each as returned or faulty
  (`/work-orders/:id/pickup-items`). Escanear equipo (`/campo/equipo`,
  `assets.scan`; `?trabajo=<id>` from a visit) reads a label with the camera
  (`components/useCameraCode.ts`, shared with the console's Scan to find) or a
  typed code, shows the asset and its holder (`POST /assets/scan` returns
  `held_by_*`), and assigns it to a client (`/assign`, or `/swap` when it is
  already out) or takes it back (`assets.assign`).
  Buscar cliente (`/campo/clientes`, `clients.view`) searches
  `GET /clients?search=` and opens a client (`/campo/clientes/:id`): contact,
  service contracts, equipment held and open work orders, each shown only
  with its own view permission. While field mode is open the page's manifest
  link points at `frontend/public/campo.webmanifest` (start at `/campo`) and
  the layout offers the browser's install prompt when there is one
  (`campo/fieldMode.ts`). On a screen up to 768px wide `Dashboard` sends a
  technician with `work_orders.view` to `/campo`; "Full site" there keeps the
  console for the rest of the browser session.
- `App.tsx` is the route source of truth.
- TanStack Query owns server-state fetching/caching where adopted.
- `frontend/src/api/client.ts` owns authenticated transport behavior.

Calendar dates (a billing period's first day, a due date, the first of the
month) are JS Dates at 00:00 UTC of that day: what the database driver returns
for a DATE column and writes back, its `timezone` being `+00:00`. Arithmetic on
them goes through `src/utils/calendarDate.js`, which uses the UTC calendar.
JavaScript's local-time methods (`getDate`, `setMonth`, `new Date(y, m, d)`)
depend on the process's time zone and must not be used for calendar dates:
they gave other days on a machine outside UTC. `tests/dateMathTimeZones.test.js`
runs the billing date code in several zones and demands identical results, and
lists the few files where local time is intended. The organization's own time
zone is not applied to these dates; a day is a UTC day.

Staff navigation is registry-driven. Every routed staff page must have a
matching entry in `frontend/src/nav/routes.ts` unless it is one of the explicit
registry exceptions. The registry feeds the rail, hub pages, and command
palette. Its `guard` must mirror the `PrivateRoute` tier, and an item must be
reachable through a rail row and/or hub card. `roles` is an audited allowlist,
not a privilege ranking. `requiredAnyPermissions` is available for sensitive
pages. Keep `navRegistry.test.ts` and `navPersonas.test.ts` aligned with routing,
grants, and intended personas.

A section may group its pages into tab sets (`TABSETS` in the registry). Such a
section takes its sidebar rows and hub cards from the sets alone, and its pages
carry no `rail`, `sub` or `card`. A set is one of two kinds. An everyday set is
a sidebar row: what people open daily. A `setup` set holds what is configured
once and rarely revisited; it is a card, with a one-line description, on the
section's setup page (`SETUP_PAGES`, rendered by `SetupPage`), and the whole
setup page has one sidebar row. No set may exceed `MAX_TABS` pages, so a tab
strip never needs an overflow menu. The layout shows `PageTabs` above every
page of a set: the tabs are links, so each page keeps its own address, route
and permission check, and the pages of a setup set also get a link back to the
setup page. Rows, cards and tabs show only what the person's permissions open;
someone with a single page of a set, or a single setup page, gets that page
directly under its own name. An everyday row leads to the page of its set
opened last in that browser. Administration, Billing, Compliance and Network are
built this way, which leaves `HUB_CARDS` empty; a section without tab sets
(Clients, Support, Field Work, Inventory) keeps one row per `rail` page.

A person may have a menu of their own (`frontend/src/nav/customMenu.ts`,
`src/services/menuService.js`, migration 031): groups they name, each holding
page addresses, arranged on `/my-menu` or with the pin button in the top bar.
An administrator holding `menu_templates.manage` can prepare a menu as a
template on `/menu-templates` and give it to user groups or people, optionally
locked. `GET /menus/mine` resolves, first match wins: a locked template given
to the person or their group, the person's own menu, the template given to the
person, the template given to their group, none. With a menu the sidebar shows
its groups and folds the standard sections under "All pages"; without one the
standard sidebar is shown. **A menu is never an access decision.** It stores
addresses only, the service never reads or writes permissions, and the
frontend passes every address through the same `canSee()` as the standard
sidebar, so a page appears in a menu only for someone whose permissions already
open it and a group left empty is hidden. Route guards and API checks are
unchanged, and the `/menus/mine` routes need no permission because they only
reorder what the caller may already open.

The UI permission helper in `frontend/src/auth/permissions.ts` prefers the
server-resolved `permissions` array, including an authoritative empty array, and
uses its hard-coded role map only as compatibility for older responses. UI
permission coverage is not uniform across all pages: follow the established
helper instead of adding a third pattern, and test that visible actions match
backend permissions.

All user-facing text must use i18next and be present in all three frontend
locales: `en`, `es`, and `pt-BR`. Follow `docs/language-guideline.md`.

## Database change contract

Migrations are sequential and append-only. `001_baseline.sql` is the whole
schema, seed data, routines, triggers and events of the first release: the 525
development migrations were squashed into it before anything was installed,
after a CI comparison proved it produces an identical database on MySQL 8.4 and
MariaDB 10.6 (including partitions and event schedules). It is never edited and
has no rollback. Every later change is a new numbered migration.
`pnpm schema:snapshot <out.json>` writes the normalized description of a
database (tables, columns, indexes, keys, CHECKs, partitions, triggers,
routines, events with their schedule relative to creation, and every row)
that the squash was proven with; two databases built different ways are
equivalent when their snapshots are identical. Determine the
next number from the filesystem; never rely on a number copied into
documentation:

```bash
find database/migrations -maxdepth 1 -type f -name '*.sql' -printf '%f\n' | sort -V | tail -1
```

For every database change:

1. Add the next numbered forward migration in `database/migrations/`. Do not
   amend an already-shipped migration.
2. Add a rollback with the identical filename in `database/rollbacks/`.
   `rollback.js` matches a rollback to its migration by the same numeric
   prefix; `rollback.js --to 1` undoes everything after the baseline, which is
   as low as it goes. A rollback must be honest about data that cannot or must
   not be restored, and one that drops or deletes evidence must refuse first
   while that evidence exists (`tests/evidenceRollbackGuards.test.js`).
3. Make DDL safe for the supported MySQL/MariaDB versions and re-execution.
   Follow current guarded stored-procedure patterns where direct
   `ALTER ... IF [NOT] EXISTS` is not portable, and drop a routine before
   creating it. Every migration after the baseline must also be safe to run a
   second time after a partial failure (guarded DDL, seeds that do not
   duplicate rows); `tests/migrationRunnerOrder.test.js` checks this and CI
   re-executes them. `migrate.js` orders files by numeric prefix and records a
   checksum of each file's SQL without comments. It warns when an applied
   migration has changed since it ran, because the change never reaches that
   database: never edit a shipped migration's statements.
4. Mirror the final structure in `database/schema.sql`.
5. Seed every new permission slug and grant it to the intended built-in roles.
   A route permission without seed/grant data locks out all ordinary users.
6. Keep `README.md` synchronized. Its latest migration number and schema table
   count are CI-checked; the database inventory and notable migration notes are also part
   of the contributor contract.
7. Run offline parity/static checks and, when a real local database is
   available, migration apply/idempotency/rollback and DB integration tests.

Do not author two migration-producing changes in parallel against the same
branch. Re-read the highest number immediately before creating the file.

## End-to-end feature contract

Not every change touches every layer, but every affected link must remain
connected:

1. **Personas and data:** identify the staff/subscriber roles, organization
   boundary, real database columns, state transitions, and failure behavior.
2. **Persistence:** create/mirror/roll back schema and seed permissions or
   scheduled work when needed.
3. **Input and model:** align validation, enums, request field names, model
   `fillable`, tenant predicates, and transaction boundaries.
4. **Backend:** wire route middleware, service/controller logic, error shape,
   audit effects, external side effects, and scheduler dispatch.
5. **Contract:** update the hand-written OpenAPI definition, regenerate the JSON,
   and regenerate frontend types.
6. **Frontend:** use the real response shape; wire route, navigation, guard,
   permission-aware actions, query invalidation, loading/error/empty states, and
   all locales.
7. **Verification and operations:** add focused tests at each changed layer,
   exercise the end-to-end flow where practical, and update operator docs/env/
   deployment inputs.

A feature is not complete when only its table, endpoint, or page exists. Trace
the real workflow from navigation through authorization and persistence back to
the rendered response.

## Commands and validation matrix

Install dependencies from the repository root:

```bash
corepack enable
pnpm install --frozen-lockfile
```

Common development commands:

```bash
# Backend, from repository root
pnpm dev
pnpm lint
pnpm test
pnpm run test:db            # SQL-level tests (tests/test_*.sql) against a real database
pnpm run migrate
pnpm run migrate:smoke-test # real database; validates migration/schema parity
pnpm run seed
pnpm run sql:check
pnpm run schema:parity      # offline
pnpm run openapi
pnpm run spec:check

# Frontend, from repository root
pnpm --filter vigabss-frontend dev
pnpm --filter vigabss-frontend run lint       # gen:api + tsc --noEmit
pnpm --filter vigabss-frontend test
pnpm --filter vigabss-frontend run i18n:check
pnpm --filter vigabss-frontend build

# End-to-end
pnpm --filter vigabss-e2e test
```

Select checks by impact; run focused tests early and the appropriate full gate
before completion:

| Impact | Minimum validation |
| --- | --- |
| Documentation/instructions only | Inspect rendered Markdown and links; `git diff --check` |
| Backend JavaScript | Focused Jest tests, `pnpm lint`, then `pnpm test` |
| SQL/model/data access | `pnpm run sql:check`, `pnpm run schema:parity`, relevant Jest tests; add real-DB checks below for migrations |
| Migration/schema/seed | Above plus `pnpm run migrate:smoke-test` and `pnpm run test:db` when Docker/MySQL is available |
| REST contract/schema | `pnpm run openapi`, `pnpm run spec:check`, frontend API generation/type-check, relevant contract tests |
| Frontend | `pnpm --filter vigabss-frontend run lint`, relevant/full frontend tests, `i18n:check`; add `build` for release-critical or routing changes |
| Critical user flow | All impacted layer checks plus `pnpm --filter vigabss-e2e test` |
| Compose/infra | Parse every changed Compose overlay with `docker compose ... config`; run relevant image/Helm/deploy checks |

Plain backend Jest uses a mocked database and does not prove MySQL behavior.
`tests/integration/db` is the exception: it runs only with `DB_INTEGRATION=1`
against a migrated, disposable database (CI's `db-integration` job, on every
PR), seeds two organizations, sweeps every `/api/v1` route as one with the
other's ids, and races the numbering, billing-period, allocation and webhook
paths. The job runs twice in parallel, with the organizations' locale set by
`DB_SWEEP_LOCALE`: as MX, which seeds and sweeps the Mexican tables, and as
global, which sweeps the global path of routes that branch on locale. Every
parameterised route must resolve to a seeded row, or be listed as
install-wide or (global only) MX-only. Point it only at a throwaway database:
it writes freely.
The sweep's write half sends one request at a time and checks every row of the
other organization after each, so CI runs it through
`src/scripts/db-integration-shards.js`: four processes, each sweeping every
fourth write route (`DB_SWEEP_SHARD`) against its own freshly migrated
database on the job's one MySQL service, then the other suites on the first
database. A change is still attributed to the single request that made it.
The script also turns off per-commit disk syncing on that server, so never
point it at a database that matters.
Frontend tests run in `America/Mexico_City` (vite.config.ts), and the
coverage floor gates CI. A page test that needs the real token, refresh and
retry path stubs only `fetch` with `src/test/fakeServer.ts` and uses
mysql2-shaped fixtures (DECIMAL strings, 0/1, UTC-midnight DATEs) instead of
mocking `@/api/client`.
`test:db` and migration smoke tests require a real local MySQL/MariaDB; the
Compose services are the documented setup. Playwright requires the full E2E
stack. If an environment-dependent command cannot run, report exactly what was
not verified and the remaining risk; never describe an unrun gate as green.
Run migration, rollback, seed, and DB integration commands only against an
explicitly identified disposable local/test database, never an unknown or
production database.

Pre-commit hooks run ESLint for backend source changes and frontend API
generation/type checking for frontend source changes. CI additionally checks
coverage, migration numbering and rollback behavior, live schema parity,
README/schema counts, MySQL and MariaDB compatibility, security scans, and
deployment artifacts. Do not weaken a check or test to make a change pass.

## Deployment architecture

- `docker-compose.yml` is the main development topology.
- `docker-compose.prod.yml` includes MySQL primary/read-replica services, Redis,
  the app, an isolated WireGuard helper, GenieACS with its MongoDB, Nginx,
  Certbot, and optional ChromaDB;
  `docker-compose.host-nginx.yml` supports a host-managed proxy.
- `docker-compose.test.yml` and `docker-compose.e2e.yml` provide database and
  full-flow test environments; `docker-compose.build.yml` supports image builds.
  The test compose builds the Dockerfile `test` stage (devDependencies and a
  MySQL client), applies migrations, runs `tests/run_tests.sh`, then Jest.
- `install.sh` is the fresh production installer. Installs use
  `/opt/vigabss`.
- `k8s/` and `charts/` provide Kubernetes and Helm deployment assets.
- Operational references live in `docs/deployment.md`,
  `docs/backup-restore.md`, `docs/firerelay.md`, `docs/freeradius/`, and
  `docs/grafana/`.

The application is the single owner of HTTP security headers across supported
topologies. Do not duplicate them in Nginx/Ingress without reviewing browser
header-combination semantics. Production proxy hop count must match
`TRUST_PROXY`, or IP-based security and rate limiting become incorrect.

The **record collector** (VigaFLOW) is a separate server that stores the NAT
records routers send; VigaBSS holds its settings and asks it questions
(`src/services/flowCollectorService.js`, install operator only,
`docs/connection-logging-compliance.md`). It is linked through the WireGuard
hub. A router reaches the collector through a tunnel of its own, so records
never pass through this server. A router managed through its RouterOS API is
connected from the page in one step (`connectRouter`, which calls
`routerosService.flowExportUpsert` and then adds the router's public key to
the collector's list); any other router runs the downloaded commands.

A **standby server** is the same install in another mode (`docs/standby.md`).
With `STANDBY_MODE=1` the app container runs `src/standby/server.js` instead of
the application (`src/server.js` decides before loading the app): no
migrations, schedulers or listeners, only the link to the main server, a status
report and a status page. Its database follows the main server's through
`/ws/standby` on the main server's HTTPS address
(`src/services/standbyLink.js`), which pipes each WebSocket to the main
database and nothing else; the database port is never published. The standby
copies the application database only (`REPLICATE_DO_DB`), is read-only, and
`install.sh` / `redeploy.sh` skip backup, grants and migrations on it. A paired
standby holds the main server's database password and encryption keys, so it
is trusted exactly as much as the main server.

Each report carries the standby's own https address (`standby_servers.own_url`,
kept only when it is a plain origin), so the main server's Standby servers page
can link to the standby's page.

The standby's page is public, so what it serves without a sign-in is one fact:
whether the copy is up to date (`publicState` in `src/standby/server.js`). The
install operator signs in there (`POST /api/v1/standby/session`, a token kept
in memory for fifteen minutes) to get the full state and the switch-over.

A standby becomes the main server only when the install operator asks on the
standby's own page (`src/standby/promotion.js` checks the sign-in against the
copied user table, in memory, with no database write). The standby program
then only leaves a file in its container; the host's `standby-agent.sh`
(systemd timer, root) finds it, runs `mysql/promote-standby.sh`, sets
`STANDBY_MODE=0` and runs `redeploy.sh`. As with the deploy agent, the host
script reads nothing from the container except whether the request exists.

The opposite direction, a main server made a standby of another
(`src/services/standbyDemotion.js`), is the one request where the host takes
data from the container: the pairing code, piped from the request file into
`src/scripts/standby-pair.js` and never held by the shell. The deploy agent
finds the request and hands over to `standby-agent.sh become-standby`, which
accepts from the pairing answer only the known settings, and only when the
database account is the one already in `.env.prod`.

The WireGuard hub's private keys stay readable only by the privileged helper
on a standby too. The standby's helper names a receiving key, the main
server's helper seals its key files to it, and the two apps carry the sealed
blob (`src/services/wireguardKeyTransfer.js`, `POST
/standby-link/wireguard-keys`, `src/standby/keySync.js`).

Optional capabilities use a mix of feature flags and service-specific
configuration; there is not one uniform gate. Preserve each subsystem's safe
disabled/no-op behavior, including the no-Redis fallback and opt-in listeners,
unless the deployment contract is intentionally changed.

Runtime identifiers carry the product name: cookie and browser-storage keys,
the default database name and user, the WireGuard hub interface (`wg-vigabss`)
and nftables table (`vigabss_wg`), the objects written to managed routers
(`vigabss-*` names and comments), metric names, and the Kubernetes resource
names. They are contracts with deployed state: renaming one needs an upgrade
path for whatever already carries the old name.

### Access technology (WISP / FTTH)

`plans.access_technology` is `wisp`, `ftth` or `both`; `contracts.access_technology`
is `wisp` or `ftth`, written when the contract is created and fixed after
that. Changing between WISP and FTTH is done with a new contract.

- `planAvailability.resolveNewContractTechnology` decides it at creation: the
  plan's technology, or the caller's choice when the plan is offered over both.
- `contractUpdateGuard` refuses a different `access_technology`, and
  `planAvailability.assertPlanKeepsTechnology` refuses moving a contract to a
  plan that is not offered over its technology (PUT, batch plan change, renew).
- To read it, use `src/utils/accessTechnology.js` (`effectiveTechnology` and
  its SQL twin `effectiveTechnologySql`), not the column: contracts from before
  migration 018 carry NULL and follow their plan.

A change of technology is a replacement contract (`contracts.replaces_contract_id`,
migration 021): `contractTransitionService.assertCanReplace` checks it when the
new contract is created (same client, old contract in service, other
technology, one open replacement), the new contract activates through the
unchanged workflow (signature required), and `lifecycleService.completeOrder`
calls `completeTransition` after the activation commit, which terminates the
old contract through `contractTerminationService.terminateContract`.
IP pools carry the same field (`ip_pools.access_technology`, default `both`).
`subscriberProvisioningService.findActivePool` gives a contract a pool of its
technology: exactly that technology first, then `both`, never the other one.

**Where speed is enforced.** `radiusAttributeService.oltEnforcedSql` (and
`isOltEnforced` for one contract) is the single rule: a contract with an ONU
in `olt_onus` that is switched on and has a service-port is rate-limited by
the OLT. For it:

- RADIUS sends no plan rate. The built-in server omits it; the FreeRADIUS
  sync puts the account in the twin group `plan_<id>_olt` (timeouts and login
  hours, no rate) and writes no per-user rate.
- `contractPlanChangeService.pushPlanChange` sets the new speed on the OLT
  (`oltProvisioningService.setSpeed`) instead of sending a rate CoA.
- FUP and soft-suspension throttles still go to the BNG (they are below the
  OLT's limit). Lifting one disconnects the session, since there is no plan
  rate to send back.
- Speed windows skip its live sessions.

Any other contract, FTTH or not, keeps its BNG limit. Do not branch on
`access_technology` for enforcement: the ONU record is what proves a limit
exists on the OLT.

### OLT command line (Huawei MA5800 / EA5800)

An OLT has no API; it is driven through its interactive command line over SSH.

- `src/services/olt/cliSession.js` is the session: send one line, read to the
  prompt, answer pagers and parameter hints. It never answers a yes/no
  question, and one call sends exactly one line (control characters refused).
  `openSsh` pins the host key: the fingerprint seen first is stored and must
  match afterwards.
- `src/services/olt/huaweiMa5800.js` is the dialect: which `display` command
  answers a question, and pure `parse*` functions for the output. Read
  operations only so far; `_display` refuses anything that is not a `display`
  command. Every result carries `raw`, because layouts vary by release and
  the driver has not run on hardware.
- `src/services/olt/oltConnectionService.js` owns `olt_connections`
  (migration 019): the password never leaves it, the address goes through
  `assertManagementTarget`, and sessions to one OLT are queued.
- Routes are under `/olt-management/{id}/connection` and `/live/*`.

- `src/services/olt/fibreFaultService.js` judges a PON port from a live read:
  LOS-type down causes mean lost signal, dying-gasp means lost power, and the
  distance each ONU had while online is kept in `olt_onu_readings`
  (migration 023) because a dark ONU reports none. `analyse` is pure. The
  distance it gives is an upper bound (the nearest ONU that lost signal), not
  an OTDR measurement.

- `src/services/olt/oltSnmpPollService.js` is the scheduled read (task
  `ftth_onu_optical_poll`, switched in the Live OLT tab): it walks six
  HUAWEI-XPON-MIB columns per OLT and stores them through
  `fibreFaultService.record`, the same path as a command-line read. The
  command line is for provisioning and on-demand checks; periodic reads go
  over SNMP. Object numbers, scales and the ifIndex layout are unverified on
  hardware and are listed at the top of that file.

- `src/services/olt/huaweiMa5800Write.js` builds changes as plans: ordered
  lists of exact command lines from validated values (`plan*` are pure), and
  `apply` sends a plan line by line and stops at the first answer the OLT
  marks as a failure. `oltProvisioningService` runs each operation as a
  preview (plan returned, nothing changed) or applied (sent, and recorded in
  `olt_operations`). ONUs it authorised are in `olt_onus`; the rate-limit
  tables it created are in `olt_traffic_tables` (migration 025). Speed is the
  pair of traffic tables on the ONU's service-port. A failed run is not
  rolled back; the log shows what ran.

A new vendor is a new dialect module registered in `DRIVERS`; the session and
the connection service do not change.

### Network tree, link health and incidents

- **The tree** is `devices.parent_device_id`: one parent per piece of network
  equipment. A root is a NAS marked `nas.is_main`; an ISP with several
  networks has several. A NAS takes part through the device that represents
  it (`nas.device_id`, created on demand by
  `topologyMapService.deviceForNode`). Subscriber equipment (`outdoor_cpe`,
  `indoor_cpe`, `onu`) is never part of the tree.
- **Health** (`linkHealthService`) gives every tree device two verdicts from
  `snmp_metrics`: `equipment` and `uplink` (the line to its parent), each
  `good`, `degraded`, `off` or `unknown` with reasons as a code plus numbers.
  `judge()` is pure. Nothing fresh (20 minutes) is `unknown`, never `good`.
  `devices.status` starts as `offline` for every device, so it is only read
  as `off` once `consecutive_poll_failures` reaches the poller's threshold
  (`observedStatus`).
  Radios are judged on traffic against the rate the radio reports now; a
  typed capacity is only the fallback. A fibre port is judged against the
  median of its own hourly optical power over seven days. Limits live in
  `organization_settings` under `link_health_limits`.
- **A customer's path** (`customerPathService.pathForContract`) walks from
  the contract's equipment (radio seen by a sector, or ONU registered on an
  OLT) up the tree to the main NAS and returns one `conclusion.side`:
  `backhaul`, `access`, `customer_link`, `customer_equipment`,
  `customer_plan`, `none` or `unknown`. What cannot be checked is returned in
  `gaps`.
- **Incidents** (`networkIncidentService`): the task `network_health_watch`
  judges the tree every five minutes and keeps one `network_incidents` row
  per faulty line or equipment. The watch opens, updates and reopens; it
  never closes and never writes to a customer. A fault that clears leaves
  the incident open (`last_good_at`). Only `close()` resolves one, and it
  requires a comment. A resolved incident is watched for seven days and the
  same fault reopens it. Each bad measurement is a
  `network_incident_samples` row; `pattern()` derives recurring or
  continuous from them.
- **Evidence**: every connection check that is kept is a `connection_checks`
  row holding the whole path as measured. The assistant keeps one whenever a
  customer reports a technical problem (`diagnosticEngineService`), and an
  escalation ticket's description includes its summary.
- **Who is written to**: only customers who reported a fault
  (`network_incident_reports`), and only after a technician closes its
  incident. `incidentNoticeService` rewrites the closing comment for them;
  each customer's message is written in the language of their last message
  in the conversation where they reported it (any language), else the
  language of their profile;
  a person approving a draft reads it in their own language
  (`review()`, cached per language in `notice_reviews`). An edited draft
  is shown in the customer's language first (`preview()`, which sends and
  saves nothing) and the text that was read is what is sent;
  it is sent by itself only when the AI policy is on, the channel is on and
  the mode is `auto_send`, otherwise it is a draft a person approves. A
  message the model did not write (thin comment, no provider, a failure) is
  always a draft. A report is written to once: reopening withdraws a draft
  that was still waiting and leaves sent ones alone, and only a new report
  from that customer while the incident is open resets it. When the fault is in our network the customer is linked
  to the incident and no technician visit is opened for them.

### VPN clients keep their own address

A full-tunnel WireGuard client (`wg-clients`) that opens this install's own
site would otherwise arrive as the Docker bridge gateway: the hub NATs the
connection out, it loops back through the host's published port, and every
client looks the same to nginx and to the app.

- The hub's nftables table (`vigabss_wg`) has two address sets, `portal4` and
  `portal6`, and a `prerouting` chain that redirects a client's TCP 443
  connection to one of those addresses to port 8443 in the hub's network
  namespace. The sets start empty; nothing is redirected until they are filled.
- `src/services/vpnPortalForwarder.js` listens on that port as the ordinary
  non-root app. It accepts tunnel-client addresses only, connects to nginx's
  port 8443 and announces the client's tunnel address with the PROXY protocol.
  TLS is passed through, not terminated. The announced address always comes
  from the accepted socket.
- `nginx/nginx.conf` listens on 8443 with `proxy_protocol` and takes the
  announced address as `$remote_addr`, so `req.ip` in the app is the tunnel
  address. **Port 8443 must never be published**: an announced address is
  trusted from private sources, and only the Compose network can reach it.
- The app resolves `APP_URL`'s host and asks the helper (`setPortalAddresses`,
  IP literals only) to fill the sets, at start and every ten minutes, and only
  while the forwarder is listening and nginx's port answers. Otherwise the
  sets are emptied and a client reaches the site as before (this is what
  happens with a host nginx or an nginx that has not loaded the new config).


### Customer routers (GenieACS)

GenieACS speaks TR-069 to customers' routers. It is the unmodified npm release
(AGPL-3.0, its licence kept beside it) in the app image under `/opt/genieacs`,
with libraries pinned by `genieacs/package-lock.json`, run as the `genieacs`
service by `genieacs/start.js`. Only its `cwmp` and `nbi` programs run.

- **Neither program asks for a login; loopback is what protects them.** The
  service shares the app's network namespace and binds 127.0.0.1. Never publish
  or proxy ports 7547 and 7557 directly. Sharing the namespace is also how it
  reaches routers through the WireGuard hub to wake them.
- **Every router message passes the app first**
  (`src/services/genieAcsProxyService.js`). An Inform must carry the
  organization's router login (`cpe_acs_logins`, one per organization, shown on
  CPE Management → Connection). The login decides the organization; a serial
  that belongs to another organization is refused. The session cookie GenieACS
  sets identifies the rest of the session.
- **`cpe_tasks` stays the one queue** (`genieAcsTaskService.js`). A router's
  queued tasks are handed to GenieACS just before its Inform is passed on, and
  settled when its session ends. Anything new that changes a router creates a
  `cpe_tasks` row; it never calls GenieACS itself. `CpeTask.create` also asks
  the router to check in at once; bulk inserts do not.
- GenieACS skips a value it remembers as already set, though the router
  may have been reset or changed by hand. Settings are therefore sent as a
  `provisions` task that reads each one from the router before setting it.
- GenieACS skips a parameter the router lacks without an error, so settling
  checks that each one exists and is writable and fails the task otherwise.
- Firmware downloads carry a placeholder address that the app replaces with
  the real one as the message passes; the router's own DownloadResponse and
  TransferComplete settle them.
- Only profiles the organization made apply to a new router by themselves. The
  global example profiles do not: the router may already be in use.
- **MongoDB holds nothing that has to be backed up.** Logins, firmware and
  tasks are in MySQL; what GenieACS knows comes back as routers check in. A
  standby does not run either service; they start when it becomes the main
  server. Below 3 GB of memory `compute_sizing` turns both off, and
  `/acs/cwmp` answers 503.
- A container in another's network namespace is left behind when that one
  restarts, so `start.js` exits after two minutes without the app (Docker then
  starts it in the new namespace) and the deploy agent starts it, and the
  WireGuard helper, if Docker gave up.

A release that needs a new password on existing servers adds it to
`GENERATED_SECRET_KEYS` in `redeploy.sh`: it is generated once when absent and
never changed.

### Service allowances follow the machine

`docker-compose.prod.yml` takes each service's memory and CPU limit, the two
InnoDB buffer pools and the Redis cache size from `VIGABSS_*` variables whose
defaults are the old fixed values. `apply_sizing` in `redeploy.sh` (run by
`install.sh` and by every redeploy) reads the host's memory and CPU count,
computes the values with `compute_sizing`, and rewrites one marked block at the
end of `.env.prod`, the file every compose invocation already reads. It never
touches a line outside the markers, omits any key the operator set outside
them, and does nothing when `VIGABSS_SIZING=manual`. The split and its floors
are documented in `docs/deployment.md` ("Sizing to the server") and pinned by
`tests/redeploySizing.test.js`.

## Recurring failure modes

- **Column/response drift:** direct SQL rows expose unaliased column names; a
  guessed frontend property silently renders `undefined`, `NaN`, or a dash.
- **Request drift:** `validate()` ignores undeclared keys unless stripping is
  enabled, while model `fillable` drops unsupported fields. A mismatched form
  key may be ignored, rejected, or accidentally reach custom SQL.
- **Tenant escape:** omitting `req.orgId`, accepting `organization_id` on update,
  or running global work inside tenant context can leak or move data.
- **User-supplied regex:** never pass a tenant-authored pattern straight to
  `new RegExp()`; V8 has no match timeout, so one catastrophic pattern stalls
  every tenant on the process. Use `src/utils/safeRegex.js` (length cap,
  nested-quantifier/backreference rejection) at write time and again at
  evaluation, and cap the subject length (config compliance rules do both).
- **Permission half-wiring:** a new slug without seed/grant data, or navigation
  without matching backend grants, produces ordinary-user 403s while privileged
  test users appear fine.
- **OpenAPI half-wiring:** spec drift can be clean even when a new Express route
  was never added to `src/utils/openapi.js`.
- **Scheduled-task half-wiring:** a seeded name without cron, scope allowlist,
  dispatcher case, or test never does useful work.
- **Stale FreeRADIUS rows:** external FreeRADIUS authenticates from the
  `radcheck`/`radreply`/`radusergroup` tables keyed by username, not from
  `radius.status`. Any path that turns service off (suspend, terminate,
  cancel, account delete/rename/deactivate) must remove those rows with
  `radiusService.syncFreeradiusContract(id, { enabled: false })` before it
  disconnects the session; turning service back on rewrites them with
  `syncFreeradiusTables(orgId, { contractId })`. The periodic full sync also
  purges rows of accounts that may no longer authenticate.
- **Transaction split:** taking a lock on one connection and reading/writing on
  another defeats the lock and can deadlock or return stale data.
- **Route shadowing:** `/:id` mounted before a literal path captures the literal.
- **Replica misuse:** a write-followed-by-read invariant cannot rely on a lagging
  replica.
- **Fake integrations:** some device drivers, live FTTH operations, scripting,
  payment, or integration paths may intentionally be incomplete. Confirm the
  service behavior; a UI that reports stubbed work as success is a defect.
- **Regex lint:** unnecessary escapes such as `\-` inside character classes fail
  the configured ESLint rule.

## Durable references

- `README.md` — operator-facing overview, configuration, schema inventory, and
  deployment/use instructions.
- `CONTRIBUTING.md` — contributor setup, style, and contribution workflow.
- `docs/language-guideline.md` — localization rules.
- `docs/openapi.json` — generated REST artifact, not the authoring source.
- `docs/architecture.md` — compatibility link to this canonical root document;
  it must not become a second architecture source.
- [Modular regional architecture plan](docs/modular-regional-architecture-plan.md)
  — proposed modularization and regional network services; not current runtime behavior.
- `isp-platform-features.md` — product/feature scope; verify completion claims
  against current code.
- `.claude/agent-memory/fullstack-autonomous-engineer/MEMORY.md` — index of
  historical implementation notes. These notes are useful leads, not current
  architectural authority; re-verify them before relying on them.

When adding a durable reference, link it here instead of copying its contents.
