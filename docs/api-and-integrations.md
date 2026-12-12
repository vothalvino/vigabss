# VigaBSS 0.1.0-alpha.67 — APIs & Integrations (§20)

## 20.1 Core REST API

All capabilities below were already built across Sections 1–19. This section
confirms they exist; gaps are noted as deferred.

| Capability | Status | Notes |
|---|---|---|
| Full CRUD — customers | EXISTS | `GET/POST/PUT/DELETE /api/v1/clients` (+ contacts, MX profile, DnD) |
| Full CRUD — plans | EXISTS | `GET/POST/PUT/DELETE /api/v1/plans` |
| Full CRUD — invoices | EXISTS | `GET/POST/PUT/DELETE /api/v1/invoices` |
| Full CRUD — tickets | EXISTS | `GET/POST/PUT/DELETE /api/v1/tickets` |
| Full CRUD — devices | EXISTS | `GET/POST/PUT/DELETE /api/v1/devices` |
| Full CRUD — OLTs | EXISTS | `/api/v1/olt-management` (§7) |
| Full CRUD — ONUs | EXISTS | `/api/v1/onu-management` (§7) |
| Full CRUD — RADIUS sessions | EXISTS | `/api/v1/radius` (§5, connection logs) |
| Pagination / filtering / sorting | EXISTS | All list endpoints accept `?limit=&offset=&search=` |
| Webhook event dispatch | EXISTS | `webhookService.js` dispatches: `payment.received`, `outage.reported`, `outage.resolved`, `ticket.created`, `device.offline`, `device.online`, `invoice.created`, `contract.suspended`, `contract.restored`, `service_order.activated`, `refund.processed`, `pppoe.auth_failures`, `maintenance.scheduled`, and more |
| OpenAPI / Swagger docs | EXISTS | `docs/openapi.json` (regenerated via `pnpm openapi`); Swagger UI at `/api/docs` |
| Rate limiting / throttling | EXISTS | `apiLimiter`, `authLimiter`, `exportLimiter`, `sseLimiter`, `webhookLimiter` in `src/middleware/rateLimit.js`; per-API-key rate limits via `api_key_rate_limits` table (§17), enforced by `orgScope` on every token request, `/graphql` included |

### Webhook Events (from notificationHooks.js)

The following event types are dispatched to registered webhooks. Invoice,
payment, suspension, reconnection, ticket and maintenance events are emitted
by `src/services/businessEvents.js` from every path that creates them, after
the write commits. They drive webhooks and the in-app (SSE) feed; subscriber
email for invoices, suspensions and suspension warnings still comes from the
billing tasks that sent it before, a suspension warning also gets its SMS, and
a maintenance window does not message subscribers.
`tests/businessEventsEmitted.test.js` fails when a listed event has no emitter.

| Event | Trigger |
|---|---|
| `payment.received` | Invoice paid |
| `outage.reported` | Outage created |
| `outage.resolved` | Outage marked resolved |
| `service_order.activated` | Service order activated |
| `invoice.created` | Invoice generated |
| `contract.suspended` | Contract suspended |
| `contract.restored` | Contract reactivated |
| `ticket.created` | Support ticket opened |
| `device.offline` | Device SNMP offline |
| `device.online` | Device SNMP back online |
| `device.trap` | SNMP trap received |
| `followup.due` | Follow-up reminder due |
| `survey.requested` | Satisfaction survey triggered |
| `ticket.escalated` | Ticket escalation |
| `maintenance.scheduled` | Maintenance window created |
| `refund.requested` | Refund request opened |
| `refund.processed` | Refund completed |
| `pppoe.auth_failures` | PPPoE auth failure threshold |
| `ip_pool.threshold` | IP pool utilization threshold |

### Inbound Payment-Provider Webhooks (Stripe / Conekta)

These are webhooks VigaBSS **receives** from a payment processor to auto-reconcile
payments and record refunds/disputes. They are **public** endpoints authenticated
by the provider's **signature** — never by a JWT: Stripe signs with HMAC-SHA256
(the `whsec_…` signing secret), Conekta signs with RSA-SHA256 (base64 `DIGEST`
header, verified with your webhook key's **public key**). The receiver **fails
closed**: if it can't verify a request, it rejects it rather than trusting it.

**What a successful payment does.** When the provider reports a capture, VigaBSS
creates a `completed` payment (method and SAT forma de pago taken from the
provider, reference = the gateway id), credits the client ledger, and applies it
exactly like **Payments → Allocate**: to the invoice the customer paid when the
transaction has one, otherwise to the client's open invoices oldest first. A
fully covered invoice is marked paid, a suspended contract on it is reconnected,
pending charge retries for it are cancelled and, for an invoice with a PPD CFDI,
the REP (Complemento de Pago) is generated. Any excess stays on the account as
credit. The payment appears in the Payments list, the client's portal history
and the revenue reports. Each capture posts once, however many events arrive
for it. If posting fails, the webhook answers `500` so the provider retries, and
the `reconcile_gateway_payments` scheduled task (every 15 minutes) posts any
succeeded transaction still missing a payment. A provider refund marks the
payment refunded, releases its allocations and re-opens those invoices.

Two receiver shapes per provider:

| Endpoint | Signing secret source | Reconciles against |
|---|---|---|
| `POST /api/v1/payment-webhooks/stripe` (and `/conekta`) | `STRIPE_WEBHOOK_SECRET` / `CONEKTA_WEBHOOK_KEY` env var | all transactions (global) |
| `POST /api/v1/payment-webhooks/stripe/{gatewayId}` (and `/conekta/{gatewayId}`) | that gateway's **Webhook Secret** (Settings → Payment Gateways) | only that gateway's org (multi-tenant) |

**Live or test (`INSTALL_MODE`).** The install is either `live` (the default)
or `test`, set in the server's environment file; see "Install mode" in
`ARCHITECTURE.md`. A Stripe gateway accepts only a secret key from that side,
its `environment` is read from the key, and a Stripe event whose `livemode` is
from the other side is answered 400 (`WEBHOOK_MODE_MISMATCH`). The signed-in
user (`GET /api/v1/auth/me`) carries `install_mode`;
`POST /api/v1/payment-gateways/{id}/test` checks a stored Stripe key by
reading the account balance.

Register **one** of these per provider account, not both. Each endpoint dedups
events on its own, so an account sending to both delivers every event twice.
Settlement is idempotent per transaction (the second delivery answers
`already_reconciled`), but every event is processed and logged twice.

**Recommended setup (multi-tenant / per-org, e.g. Stripe):**

1. Billing → Billing setup → Payment Gateways → add or edit your Stripe gateway; enter the
   publishable and secret keys. Save.
2. Re-open the gateway. Copy the **Webhook URL** shown on the form
   (`https://<your-host>/api/v1/payment-webhooks/stripe/<gatewayId>`).
3. In the Stripe dashboard → Developers → Webhooks → add an endpoint with that
   URL and subscribe to **all** of these events:

   | Event | Needed for |
   |---|---|
   | `checkout.session.completed` | Portal and payment-link card payments (Stripe Checkout), **and** autopay card enrollment (setup mode). Without it these payments never reconcile. |
   | `checkout.session.async_payment_succeeded` | Checkout payments with delayed methods (for example OXXO) |
   | `checkout.session.async_payment_failed` | Same, when the delayed payment fails |
   | `checkout.session.expired` | Abandoned Checkout sessions (marks the pending attempt failed) |
   | `payment_intent.succeeded` | Autopay / off-session charges (and a backup match for Checkout) |
   | `payment_intent.payment_failed` | Failed autopay charges (drives the retry queue) |
   | `charge.refunded` | Refunds made in the Stripe dashboard (full refunds only) |
   | `charge.dispute.created` | Chargebacks |
   | `charge.dispute.closed` | Chargeback outcome. A lost dispute reverses the payment and re-opens its invoices, like a refund. |

4. Stripe shows a signing secret (`whsec_…`). Paste it into the gateway's
   **Webhook Secret** field in Settings and save.
5. Send a test event from Stripe; it should return `200 {received:true}`.

VigaBSS sends a fixed `Stripe-Version` with every Stripe API call (override it
with `STRIPE_API_VERSION` only if Stripe retires the built-in one), so the
account's default API version does not matter. Webhook events use the version
of the webhook endpoint; any current version works.

When a Stripe payment settles, VigaBSS reads the charge to learn how it was
really paid (credit card, debit card, OXXO or bank transfer) and records that
method, which sets the SAT forma de pago on the payment receipt (REP). If
Stripe cannot be reached at that moment the payment is still recorded, as a
card payment unless OXXO was the only method offered.

**Conekta setup.** Conekta does not use a shared secret. Create a webhook key
once with `POST https://api.conekta.io/webhook_keys` (body `{"active": true}`,
authenticated with your private API key). The response contains `public_key`, a
PEM block (`-----BEGIN PUBLIC KEY----- …`). Paste that whole PEM into the Conekta
gateway's **Webhook Secret** field (per-gateway URL
`/api/v1/payment-webhooks/conekta/<gatewayId>`), or set it as
`CONEKTA_WEBHOOK_KEY` for the global URL (one line with `\n` escapes is
accepted). Subscribe the Conekta webhook to `order.paid`, `order.payment_failed`,
`charge.refunded` and `charge.chargeback.created`. A value that is not an RSA
public key (for example an old HMAC secret) is treated as not configured and the
endpoint answers `503`. Verification is built from Conekta's published sample;
confirm it once with a real sandbox event before going live.

**Responses:** `200` accepted · `400 WEBHOOK_INVALID_PAYLOAD` (malformed body) ·
`401 WEBHOOK_SIGNATURE_INVALID` (bad signature) · `404 WEBHOOK_GATEWAY_NOT_FOUND`
(unknown `gatewayId`) · `503 WEBHOOK_NOT_CONFIGURED` (no signing secret set —
**payments will not auto-reconcile until you set one**). For local testing only,
`ALLOW_UNSIGNED_WEBHOOKS=true` processes unsigned bodies when `NODE_ENV` is
`development` or `test`. Production and custom environments ignore the flag.

> Note: the outbound charge/refund path already uses each gateway's own encrypted
> API key (`api.stripe.com`), so once the webhook secret is set the provider is
> fully wired end-to-end.

### 20.1 Deferred / Gap Notes

- **new subscriber** webhook event: `service_order.activated` is the closest existing event and covers new subscriber activation. A dedicated `client.created` webhook event does not exist — noted as a minor gap; not added in this section to avoid unscoped changes to notificationHooks.js.
- **Sorting on list endpoints**: The existing pattern is `?search=` + `?limit=`/`?offset=`; explicit `?sort_by=`/`?sort_dir=` parameters are not universally implemented across all routes. Assessed as a mass-refactor deferred item.

---

## 20.2 Third-Party Integration Framework

### Architecture

Three new tables (migrations 348–349):

| Table | Purpose |
|---|---|
| `integration_providers` | Read-only catalog of 27 supported providers (seeded in migration 348) |
| `integration_connections` | Per-org configured connection instances; `credentials_enc` column uses AES-256-GCM (same `encrypt()`/`decrypt()` util as §6 alert channels and §17) |
| `integration_sync_logs` | Execution records per connection (direction, status, counts, error) |

### API Endpoints

Base path: `/api/v1/integrations` — all require JWT auth + `X-Org-Id`.

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/integrations/providers` | `integration_providers.view` | List provider catalog (filterable by `?category=`) |
| GET | `/integrations/providers/:id` | `integration_providers.view` | Get single provider |
| GET | `/integrations/connections` | `integration_connections.view` | List org connections (no credentials returned) |
| POST | `/integrations/connections` | `integration_connections.create` | Create connection (credentials encrypted) |
| GET | `/integrations/connections/:id` | `integration_connections.view` | Get connection (no credentials) |
| PUT | `/integrations/connections/:id` | `integration_connections.update` | Update connection; re-encrypts credentials if provided |
| DELETE | `/integrations/connections/:id` | `integration_connections.delete` | Hard delete (destroys credentials) |
| POST | `/integrations/connections/:id/test` | `integration_connections.test` | Test connection |
| POST | `/integrations/connections/:id/sync` | `integration_connections.sync` | Trigger sync |
| GET | `/integrations/connections/:id/logs` | `integration_sync_logs.view` | List sync logs |

### Provider Catalog

27 providers seeded across 8 categories:

| Category | Providers | Status |
|---|---|---|
| `accounting` | QuickBooks, ContPAQi, SAP, ERPNext | STUBBED |
| `payment_gateway` | Stripe, PayPal, Conekta, Openpay, MercadoPago, OXXO Pay | Stripe + Conekta DELEGATE to `paymentGatewayService.js`; PayPal, Openpay, MercadoPago, OXXO Pay STUBBED |
| `communication` | Twilio, Vonage, WhatsApp Business, SendGrid | Twilio + Vonage DELEGATE to `smsTransport.js`; SendGrid DELEGATES to `emailTransport.js`; WhatsApp Business STUBBED |
| `maps` | Google Maps, OpenStreetMap, MapBox | STUBBED |
| `monitoring` | Zabbix, Prometheus, Grafana, PRTG | STUBBED |
| `helpdesk` | Zendesk, Freshdesk, osTicket | STUBBED |
| `tax_sat` | CFDI 4.0 PAC | DELEGATES to `cfdiService.js` |
| `lorawan` | ChirpStack | STUBBED |

### Credential Security

- Credentials are encrypted using `encrypt()` from `src/utils/encryption.js` (AES-256-GCM, 12-byte IV, 16-byte auth tag, `iv:authTag:ciphertext` hex format) before storage in `credentials_enc`.
- Credentials are **never returned** in any API response — the `credentials_enc` column is excluded from all SELECT queries in `integrationService.js`.
- Credentials are **never logged** — the service explicitly avoids logging the credentials object.
- On DELETE, the row (including `credentials_enc`) is hard-deleted.

### Stub Notice

`testConnection()` and `sync()` are **fully stubbed** for all providers. They:
1. Verify the connection exists and is enabled.
2. Insert a `integration_sync_logs` row with `status = 'stubbed'`.
3. Update `integration_connections.status` to `'active'` and `last_synced_at`.
4. Return the log entry.

No live HTTP calls are made. Connectors for providers that have existing VigaBSS services (Stripe/Conekta, Twilio/Vonage, SendGrid, CFDI PAC) note the delegation path in code comments but do not call those services from `testConnection`/`sync` — the existing services have their own connectivity mechanisms (circuit breakers, PAC health checks).

### Frontend

`/integrations` route — `IntegrationsPage.tsx` — 3-tab UI:

1. **Providers** — filterable catalog table
2. **Connections** — CRUD form + test/sync/delete actions; note on credential encryption shown to user
3. **Sync Logs** — per-connection log history (viewed by clicking "Logs" on a connection)

Navigation: Admin section → "Integrations" (`nav.integrations` i18n key, en/es/pt-BR).
