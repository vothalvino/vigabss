// =============================================================================
// VigaBSS 5.0 — Application Configuration
// =============================================================================

const crypto = require('crypto');

// TRUST_PROXY is a hop count. Express turns a number n into "trust the n
// nearest hops", so parseInt read '10.0.0.1' as 10 and '172.16.0.0/12' as 172,
// trusting arbitrarily many spoofable X-Forwarded-For entries (SEC-27). Only
// a whole number 0-5 is accepted; anything else is null and fails boot.
const MAX_TRUST_PROXY_HOPS = 5;
const parseTrustProxy = (raw, fallback) => {
  if (raw === undefined || raw === '') return fallback;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n <= MAX_TRUST_PROXY_HOPS ? n : null;
};

const parseIntEnv = (key, fallback) => {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? fallback : n;
};

const parseBoolEnv = (key, fallback) => {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  return v === 'true' || v === '1';
};

const DEFAULT_JWT_SECRET = 'change-me-in-production-this-default-jwt-secret-is-not-secure!!!';
const REQUIRED_JWT_ALGORITHM = 'HS256';
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '3000', 10),
  appUrl: process.env.APP_URL || 'http://localhost:3000',

  // Number of reverse-proxy hops in front of the app (Express `trust proxy`).
  // Without this, `req.ip` is the proxy's address for every client, which
  // collapses all per-IP rate limiting into ONE shared bucket — active users
  // exhaust it and get bounced to the login screen when /auth/refresh 429s.
  // Production deploys (docker-compose.prod, install.sh, host-nginx) all put
  // exactly one Nginx in front of the app, hence the production default of 1.
  // Set TRUST_PROXY to the real hop count for other topologies (e.g. 2 behind
  // an LB + Nginx); 0 disables (direct exposure, no proxy).
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY, (process.env.NODE_ENV || 'development') === 'production' ? 1 : 0),

  jwt: {
    secret: process.env.JWT_SECRET || DEFAULT_JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '24h',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '60m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    algorithm: process.env.JWT_ALGORITHM || REQUIRED_JWT_ALGORITHM,
  },

  log: {
    level: process.env.LOG_LEVEL || 'debug',
  },

  // CORS — comma-separated allowlist of origins, e.g. "https://app.vigabss.example,https://admin.vigabss.example"
  corsOrigins: process.env.CORS_ORIGINS || '',

  // IP allowlist for admin endpoints — comma-separated IPv4 addresses and/or CIDR ranges.
  // Production admin routes fail closed when this is empty or entirely invalid;
  // development/test leave the control disabled when it is empty.
  // Example: "10.0.0.0/8,203.0.113.5"
  adminIpAllowlist: process.env.ADMIN_IP_ALLOWLIST || '',

  // Sign-in IP blocking (migration 013, services/loginSecurityService.js):
  // an IP with LOGIN_IP_BLOCK_THRESHOLD failed sign-ins within
  // LOGIN_IP_BLOCK_WINDOW_MINUTES is refused at every sign-in route for
  // LOGIN_IP_BLOCK_HOURS; an IP blocked before in the last 30 days gets 7
  // days, then 30. Private, loopback and CGNAT addresses are never blocked
  // on their own; LOGIN_IP_BLOCK_EXEMPT adds exact IPs to that list.
  loginIpBlock: {
    enabled: parseBoolEnv('LOGIN_IP_BLOCK_ENABLED', true),
    threshold: parseIntEnv('LOGIN_IP_BLOCK_THRESHOLD', 20),
    windowMinutes: parseIntEnv('LOGIN_IP_BLOCK_WINDOW_MINUTES', 60),
    hours: parseIntEnv('LOGIN_IP_BLOCK_HOURS', 24),
    exempt: (process.env.LOGIN_IP_BLOCK_EXEMPT || '').split(',').map((v) => v.trim()).filter(Boolean),
  },

  // Rate limit overrides (requests per window)
  rateLimit: {
    windowMs: parseIntEnv('RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
    // Per-IP general API budget. The SPA fires dozens of calls per page view,
    // and office NATs put many staff behind one IP — 200 starved real usage.
    api: parseIntEnv('RATE_LIMIT_API', 2000),
    auth: parseIntEnv('RATE_LIMIT_AUTH', 20),
    // POST /auth/password-reset/request specifically (on top of the shared
    // `auth` bucket above, which already covers it by prefix). Once wired to
    // actually send email, this endpoint becomes a mail-bombing and
    // enumeration-timing vector distinct from login/register, so it gets its
    // own tighter per-IP budget rather than sharing the looser 20/window.
    passwordReset: parseIntEnv('RATE_LIMIT_PASSWORD_RESET', 5),
    // Session-keepalive endpoints (/auth/me, /auth/refresh, /auth/logout,
    // /auth/switch-organization) get their own per-IP bucket so a busy
    // dashboard can never starve its own session and force a re-login.
    session: parseIntEnv('RATE_LIMIT_SESSION', 240),
    public: parseIntEnv('RATE_LIMIT_PUBLIC', 60),
    upload: parseIntEnv('RATE_LIMIT_UPLOAD', 30),
    export: parseIntEnv('RATE_LIMIT_EXPORT', 20),
    sse: parseIntEnv('RATE_LIMIT_SSE', 10),
    webhook: parseIntEnv('RATE_LIMIT_WEBHOOK', 100),
    // POST /acs/cwmp per source IP. A CPE session is a handful of requests and
    // periodic Informs are hourly, but many CPEs can share one NAT address.
    acs: parseIntEnv('RATE_LIMIT_ACS', 3000),
    // POST /bulk/email only — a mass-send action reaching real client
    // inboxes, the same rationale passwordReset/verifyEmailResend already
    // get their own tighter per-IP budget on top of the shared `api` bucket.
    bulkEmail: parseIntEnv('RATE_LIMIT_BULK_EMAIL', 10),
    // POST /trap-forwarding-rules/:id/test sends a real email/HTTPS request.
    // Give it a small, independent per-operator budget instead of letting a
    // compromised authorized session consume the broad SPA/API allowance.
    trapForwardingTest: parseIntEnv('RATE_LIMIT_TRAP_FORWARDING_TEST', 10),
    emailSettingsTest: parseIntEnv('RATE_LIMIT_EMAIL_SETTINGS_TEST', 5),
    // POST /reseller-app/leads per reseller per window (lead sign-ups).
    resellerSignup: parseIntEnv('RATE_LIMIT_RESELLER_SIGNUP', 30),
    // GET /reseller-app/collect/lookup per collecting reseller, per window
    // and per 24 hours: an exact customer number or phone finds any
    // subscriber of the ISP, and customer numbers are sequential, so a script
    // must not be able to walk them.
    resellerLookup: parseIntEnv('RATE_LIMIT_RESELLER_LOOKUP', 30),
    resellerLookupDaily: parseIntEnv('RATE_LIMIT_RESELLER_LOOKUP_DAILY', 300),
    // Per-organization rolling-24h RECIPIENT-count budget for POST
    // /bulk/email (not a request count — one request already fans out to up
    // to 1000 recipients, so request-count alone under-protects against
    // mail-bombing). Enforced via cacheService, not express-rate-limit.
    bulkEmailDailyRecipients: parseIntEnv('RATE_LIMIT_BULK_EMAIL_DAILY_RECIPIENTS', 5000),
    // The window of the per-user limit on org-scoped requests
    tenantWindowMs: parseIntEnv('RATE_LIMIT_TENANT_WINDOW_MS', 15 * 60 * 1000),
    // Concurrent long-lived streams (SSE, GraphQL subscriptions) per user or
    // API token, and per organization (GQL-06).
    streamsPerPrincipal: parseIntEnv('RATE_LIMIT_STREAMS_PER_PRINCIPAL', 10),
    streamsPerOrg: parseIntEnv('RATE_LIMIT_STREAMS_PER_ORG', 200),
    // Org-scoped requests per user or API token inside one organization.
    tenantPrincipalApi: parseIntEnv('RATE_LIMIT_TENANT_PRINCIPAL_API', 1000),
  },

  // TR-069 ACS (/acs/cwmp). Every CWMP message must authenticate (NET-04):
  // with the CPE's own acs_username/password, or — for first contact by a
  // device that has no credentials of its own yet — with this ACS-wide
  // credential. Without it, unknown CPEs cannot auto-register.
  acs: {
    // Who speaks TR-069 to the routers: 'genieacs' (the service
    // docker-compose.prod.yml runs beside the app) or 'builtin', the server in
    // services/acsService.js, which the Helm chart and development still use.
    server: process.env.TR069_SERVER === 'genieacs' ? 'genieacs' : 'builtin',
    genieCwmpUrl: process.env.GENIEACS_CWMP_URL || 'http://127.0.0.1:7547/',
    genieNbiUrl: process.env.GENIEACS_NBI_URL || 'http://127.0.0.1:7557/',
    username: process.env.ACS_USERNAME || '',
    password: process.env.ACS_PASSWORD || '',
    autoRegistrationsPerHour: parseIntEnv('ACS_AUTO_REGISTRATIONS_PER_HOUR', 30),
    maxBody: process.env.ACS_MAX_BODY || '512kb',
  },

  // Request timeout in milliseconds (0 = disabled)
  requestTimeoutMs: parseIntEnv('REQUEST_TIMEOUT_MS', 30000),

  // Embedded RADIUS server (auth + accounting). Opt-in: enable to make VigaBSS
  // itself the RADIUS server for NAS devices (no external FreeRADIUS needed).
  radiusServer: {
    enabled: parseBoolEnv('RADIUS_SERVER_ENABLED', false),
    authPort: parseIntEnv('RADIUS_AUTH_PORT', 1812),
    acctPort: parseIntEnv('RADIUS_ACCT_PORT', 1813),
    // Fallback shared secret for NAS clients that have no per-NAS secret set
    // (per-NAS nas.secret is preferred). Empty = require a per-NAS secret.
    secret: process.env.RADIUS_SERVER_SECRET || '',
  },

  // Who runs this INSTALL: comma-separated users.id values. Overrides the
  // users.is_install_operator flag (migration 444) when set; leave empty to use
  // the flag. IDs rather than emails on purpose — users.email is in
  // User.fillable, so an email allowlist would be writable by the very persona
  // the gate excludes. See services/installOperator.js.
  installOperatorUserIds: (process.env.INSTALL_OPERATOR_USER_IDS || '')
    .split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0),

  // How long an open accounting session (start/interim with no stop) still
  // counts as LIVE for duplicate-session enforcement. A NAS reboot or a lost
  // Acct-Stop leaves a ghost "open" row forever; without this window the
  // 5-minute kicker reads a 1-session subscriber as over-limit and disconnects
  // their REAL session every cycle. NASes send interim updates every 5–30
  // minutes, so 60 tolerates slow interims and accounting hiccups while a
  // ghost stops counting within the hour. Applies to accounting rows from both
  // the embedded server and external FreeRADIUS.
  radiusSessionLivenessMinutes: parseIntEnv('RADIUS_SESSION_LIVENESS_MINUTES', 60),

  // WireGuard VPN hub — two surfaces: per-NAS tunnels (wg-vigabss) + user access tunnels (wg-clients).
  // The public app initializes disabled; the installation-wide DB setting is
  // loaded after database startup. Production kernel work is delegated to the
  // isolated helper rather than granting this process NET_ADMIN.
  // HARD CONSTRAINT: VigaBSS NEVER writes /ip/service or /ip/firewall on the router.
  wireguard: {
    serverEnabled:    parseBoolEnv('WG_SERVER_ENABLED', false),
    serverInterface:  process.env.WG_SERVER_INTERFACE  || 'wg-vigabss',
    serverEndpoint:   process.env.WG_ENDPOINT_HOST || process.env.DOMAIN || '', // public host NAS+clients dial; defaults to DOMAIN (the TLS host)
    serverListenPort: parseIntEnv('WG_LISTEN_PORT',        51820),
    serverPublicKey:  process.env.WG_SERVER_PUBLIC_KEY  || '',   // wg-vigabss public key (auto-generated on boot; pin only for an external key)
    serverSubnet:     process.env.WG_SERVER_SUBNET      || '10.255.0.0/16', // NAS peer pool
    keepalive:        parseIntEnv('WG_KEEPALIVE',           25),
    // DNS servers written into full-tunnel client configs. Without them a phone
    // keeps its network's resolver, often a private address the hub refuses to
    // forward to, so names stop resolving. Empty disables the line.
    clientDns:        process.env.WG_CLIENT_DNS ?? '1.1.1.1, 9.9.9.9',
    // IPv6 for full-tunnel clients (off by default). Each tunnel gets an address
    // in clientSubnetV6 derived from its IPv4 one, and the hub NATs it out. The
    // hub's Docker network must have IPv6 too: docker-compose.prod.yml turns
    // that on from the same WG_IPV6 switch.
    ipv6Enabled:      parseBoolEnv('WG_IPV6', false),
    clientSubnetV6:   process.env.WG_CLIENT_SUBNET_V6 || 'fd99:7669:6761::/64',
    clientDnsV6:      process.env.WG_CLIENT_DNS_V6 ?? '2606:4700:4700::1111, 2620:fe::fe',
    clientInterface:  process.env.WG_CLIENT_INTERFACE   || 'wg-clients',
    clientSubnet:     process.env.WG_CLIENT_SUBNET      || '10.99.0.0/16',  // user peer pool
    // Active self-service peers per user and per organization (RTE-12).
    maxPeersPerUser:  parseIntEnv('WG_MAX_PEERS_PER_USER', 5),
    maxPeersPerOrg:   parseIntEnv('WG_MAX_PEERS_PER_ORG', 250),
    clientListenPort: parseIntEnv('WG_CLIENT_LISTEN_PORT', 51821),
    clientPublicKey:  process.env.WG_CLIENT_SERVER_PUBLIC_KEY || '', // wg-clients public key handed to users in .conf
    keyDir:           process.env.WG_KEY_DIR || '/etc/wireguard', // persistent dir for auto-generated server keypairs (mount a volume here)
  },

  // VoIP/RTC address-list auto-updater (voipRangesService). Refreshes the
  // vigabss-voip address-list on managed NAS from provider IP-range endpoints so
  // the §VoIP realtime-priority mangle keeps matching current RTC media servers.
  // Whether it runs is the scheduled task's own switch (Network → NAS →
  // "Refresh VoIP ranges every week"), not an environment variable.
  voipRanges: {
    // Comma-separated source URLs; each returns CIDRs as plain lines or Google-style
    // JSON ({prefixes:[{ipv4Prefix}]}). Default = Zoom's published RTC ranges (Zoom is
    // a real-time-only service, so prioritising all of it is safe — unlike all-of-Meta/
    // Google, which over-match bulk traffic and are intentionally NOT defaulted).
    sourceUrls: (process.env.VOIP_RANGES_SOURCE_URLS || 'https://assets.zoom.us/docs/ipranges/Zoom.txt')
      .split(',').map((s) => s.trim()).filter(Boolean),
    maxEntries:     parseIntEnv('VOIP_RANGES_MAX_ENTRIES', 4000),
    fetchTimeoutMs: parseIntEnv('VOIP_RANGES_FETCH_TIMEOUT_MS', 10000),
  },

  // Feature flags — set FEATURE_*=true to enable
  features: {
    cfdi: parseBoolEnv('FEATURE_CFDI', true),
    radius: parseBoolEnv('FEATURE_RADIUS', true),
    twoFactor: parseBoolEnv('FEATURE_2FA', true),
    webhooks: parseBoolEnv('FEATURE_WEBHOOKS', true),
    snmp: parseBoolEnv('FEATURE_SNMP', true),
    sso: parseBoolEnv('FEATURE_SSO', false),
  },

  // Geocoding — resolves a client service address to GPS coordinates for the
  // map pin (isp-platform-features.md §1.1). Disabled when no API key is set.
  geocoding: {
    googleApiKey: process.env.GOOGLE_MAPS_API_KEY || '',
    timeoutMs: parseIntEnv('GEOCODING_TIMEOUT_MS', 8000),
  },

  // The one live/test switch of the install (src/utils/installMode.js).
  // 'live' is the default: real payments, fiscally valid invoices. The
  // developer's demo or maintenance server sets INSTALL_MODE=test, and then
  // only test payment keys and sandbox invoice stamping work.
  install: {
    mode: (process.env.INSTALL_MODE || 'live').trim().toLowerCase(),
  },

  // WhatsApp customer support (docs/whatsapp-support-design.md). Inbound webhook
  // + number->client linking. Provider auto-detected from configured secrets:
  //   meta   — WHATSAPP_APP_SECRET set (Cloud API, X-Hub-Signature-256 HMAC)
  //   twilio — else TWILIO_AUTH_TOKEN set (X-Twilio-Signature)
  // Outbound replies go through smsTransport (channel:'whatsapp').
  whatsapp: {
    provider: process.env.WHATSAPP_PROVIDER || 'auto', // auto | meta | twilio
    // Bot language before a number is linked to a client (ASY-40): en | es | pt-BR.
    botDefaultLocale: process.env.WHATSAPP_BOT_DEFAULT_LOCALE || 'es',
    appSecret: process.env.WHATSAPP_APP_SECRET || '',      // Meta Cloud API app secret
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || '',  // Meta GET webhook-verification token
    // Meta Cloud API outbound (replies within the 24h customer-service window).
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
    graphVersion: process.env.WHATSAPP_GRAPH_VERSION || 'v26.0',
    // Public business number customers message, E.164 (no 'whatsapp:' prefix),
    // used to build wa.me deep links. Falls back to the Twilio WhatsApp sender.
    businessNumber: process.env.WHATSAPP_BUSINESS_NUMBER || process.env.TWILIO_WHATSAPP_FROM || '',
    // Server pepper mixed into linking/step-up code hashes so a stolen
    // whatsapp_verifications row can't be brute-forced offline (codes are short
    // numeric). Defaults to a key derived from the JWT secret with its own
    // label (SEC-23), so the pepper is never the token signing key itself.
    otpPepper: process.env.WHATSAPP_OTP_PEPPER || Buffer.from(crypto.hkdfSync(
      'sha256', process.env.JWT_SECRET || DEFAULT_JWT_SECRET, '', 'vigabss whatsapp otp pepper v1', 32,
    )).toString('hex'),
    linkCodeTtlMinutes: parseIntEnv('WHATSAPP_LINK_CODE_TTL_MIN', 10),
    // Per-phone abuse limits (enforced in the bot, not express-rate-limit).
    maxCodeAttempts: parseIntEnv('WHATSAPP_MAX_CODE_ATTEMPTS', 5),
    maxCodesPerHour: parseIntEnv('WHATSAPP_MAX_CODES_PER_HOUR', 5),
    // A bound number unused this long must be linked again (0 = never) (SUP-04).
    linkIdleDays: parseIntEnv('WHATSAPP_LINK_IDLE_DAYS', 180),
    defaultCountry: process.env.WHATSAPP_DEFAULT_COUNTRY || 'MX',
  },
};

/**
 * Validate critical environment variables at startup.
 * Called from server.js before the server begins listening.
 * Throws on misconfiguration in production; logs warnings in development.
 */
// Shared secrets that authenticate machine-to-machine ingest (WHK-15). A
// short or sample value lets a collector endpoint be guessed online.
const MACHINE_SECRETS = [
  ['FIRERELAY_TUNNEL_SECRET', 'FireRelay tunnel agents'],
  ['STRIPE_WEBHOOK_SECRET', 'POST /api/v1/payment-webhooks/stripe (install-wide secret)'],
];
const MIN_MACHINE_SECRET_LENGTH = 32;
const SAMPLE_SECRET_RE = /^(change[-_ ]?me|secret|password|test|example|replace[-_ ]?me|x+|0+|1234.*)$/i;

function weakSecretReason(value) {
  if (value.length < MIN_MACHINE_SECRET_LENGTH) return `is shorter than ${MIN_MACHINE_SECRET_LENGTH} characters`;
  if (SAMPLE_SECRET_RE.test(value) || new Set(value).size < 10) return 'looks like a sample or low-entropy value';
  return null;
}

function checkMachineSecrets(errors, warnings, isProduction, logger) {
  const live = [];
  for (const [key, endpoint] of MACHINE_SECRETS) {
    const value = process.env[key];
    if (!value) continue;
    const reason = weakSecretReason(value);
    if (reason) {
      const msg = `${key} ${reason}; use at least ${MIN_MACHINE_SECRET_LENGTH} random characters (e.g. openssl rand -hex 32)`;
      if (isProduction) errors.push(msg); else warnings.push(msg);
    }
    live.push(endpoint);
  }
  // Conekta signs with a key pair; the variable holds the public key PEM.
  if (process.env.CONEKTA_WEBHOOK_KEY) {
    try {
      // The same rule as paymentGatewayService.parseConektaPublicKey.
      const key = require('crypto').createPublicKey(process.env.CONEKTA_WEBHOOK_KEY.replace(/\\n/g, '\n'));
      if (key.asymmetricKeyType !== 'rsa') throw new Error('not an RSA key');
      live.push('POST /api/v1/payment-webhooks/conekta (install-wide key)');
    } catch (_err) {
      const msg = 'CONEKTA_WEBHOOK_KEY is not a valid public key PEM; Conekta webhooks will fail verification';
      if (isProduction) errors.push(msg); else warnings.push(msg);
    }
  }
  if (typeof logger?.info === 'function') {
    logger.info({ sharedSecretEndpoints: live },
      live.length ? `Shared-secret ingest endpoints enabled: ${live.join('; ')}` : 'No shared-secret ingest endpoints are enabled');
  }
}

function validateEnv(logger) {
  const errors = [];
  const warnings = [];
  const isProduction = config.env === 'production';
  // The insecure default JWT secret, a non-HS256 algorithm, or a wrong-length
  // secret are only tolerable in a local dev/test sandbox. Treat them as FATAL
  // in every other environment (production, staging, or any custom NODE_ENV) so
  // an internet-exposed non-prod instance can never run with a forgeable
  // token-signing secret.
  const allowInsecureSecret = config.env === 'development' || config.env === 'test';

  // JWT secret: must be the generated local 64-character HS256 secret outside dev/test.
  const secretLen = config.jwt.secret.length;
  if (config.jwt.algorithm !== REQUIRED_JWT_ALGORITHM) {
    const msg = `JWT_ALGORITHM must be ${REQUIRED_JWT_ALGORITHM}`;
    if (!allowInsecureSecret) errors.push(msg); else warnings.push(msg);
  }
  if (config.jwt.secret === DEFAULT_JWT_SECRET) {
    const msg = 'JWT_SECRET is set to the insecure default — set a unique random 64-character HS256 secret';
    if (!allowInsecureSecret) errors.push(msg); else warnings.push(msg);
  }
  if (secretLen !== 64 && config.jwt.secret !== DEFAULT_JWT_SECRET) {
    const msg = 'JWT_SECRET must be exactly 64 characters for HS256';
    if (!allowInsecureSecret) errors.push(msg); else warnings.push(msg);
  }

  if (config.trustProxy === null) {
    errors.push(`TRUST_PROXY must be a hop count from 0 to ${MAX_TRUST_PROXY_HOPS} (got "${process.env.TRUST_PROXY}"); IP or CIDR values are not supported`);
  } else if (typeof logger?.info === 'function') {
    logger.info({ trustProxy: config.trustProxy }, `Trusting ${config.trustProxy} reverse-proxy hop(s) for client addresses`);
  }

  checkMachineSecrets(errors, warnings, isProduction, logger);

  // Encryption key: required outside a development/test sandbox (SEC-28). It
  // was fatal only in production, so a staging or custom NODE_ENV install
  // stored gateway secrets, PAC passwords and TOTP secrets in plaintext.
  if (!process.env.ENCRYPTION_KEY) {
    const msg = 'ENCRYPTION_KEY is not set — payment gateway secrets, PAC passwords, webhook secrets and TOTP secrets will be stored in plaintext';
    if (!allowInsecureSecret) errors.push(msg); else warnings.push(msg);
  } else if (!HEX_64_RE.test(process.env.ENCRYPTION_KEY)) {
    const msg = 'ENCRYPTION_KEY must be a 64-character hex string (256 bits)';
    if (!allowInsecureSecret) errors.push(msg); else warnings.push(msg);
  }
  const previousKeys = String(process.env.ENCRYPTION_KEYS_PREVIOUS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (previousKeys.some(k => !HEX_64_RE.test(k))) {
    errors.push('ENCRYPTION_KEYS_PREVIOUS must list 64-character hex keys, comma-separated');
  }

  // Links in emails, OAuth redirects and the Secure cookie flag assume HTTPS;
  // an http APP_URL in production sends portal and reset links in clear text.
  if (!['live', 'test'].includes(config.install.mode)) {
    errors.push(`INSTALL_MODE must be "live" or "test" (got "${config.install.mode}")`);
  }

  if (isProduction && !/^https:\/\//i.test(config.appUrl)) {
    errors.push(`APP_URL must be an https:// URL in production (got "${config.appUrl}")`);
  }

  if (isProduction && !config.adminIpAllowlist.trim()) {
    warnings.push('ADMIN_IP_ALLOWLIST is not set — admin IP protection will use GUI-managed per-organization policies; unconfigured organizations show a warning until activation');
  }

  // WireGuard: the install-wide GUI setting controls activation. The endpoint
  // derives from DOMAIN and helper-owned keys are generated on first enable.
  if (config.wireguard.serverEnabled && isProduction) {
    if (!config.wireguard.serverEndpoint) {
      warnings.push('WireGuard is enabled but no endpoint resolved (set WG_ENDPOINT_HOST or DOMAIN) — issued NAS/user configs will lack a reachable server address');
    }
    if (!config.wireguard.serverPublicKey) {
      warnings.push('WG_SERVER_PUBLIC_KEY is not set — it will be auto-generated by the host bootstrap and persisted to WG_KEY_DIR (set only to pin an externally-managed key)');
    }
    if (!config.wireguard.clientPublicKey) {
      warnings.push('WG_CLIENT_SERVER_PUBLIC_KEY is not set — it will be auto-generated by the host bootstrap and persisted to WG_KEY_DIR (set only to pin an externally-managed key)');
    }
  }

  // WhatsApp: inbound (Meta) is detected from WHATSAPP_APP_SECRET, but outbound
  // replies need the SEPARATE WHATSAPP_PHONE_NUMBER_ID + WHATSAPP_ACCESS_TOKEN.
  // With only the app secret set, a number can be bound but the "connected"
  // reply silently fails — warn so the install isn't a half-configured dead end.
  if (config.whatsapp.appSecret && (!config.whatsapp.phoneNumberId || !config.whatsapp.accessToken)) {
    warnings.push('WHATSAPP_APP_SECRET is set (Meta inbound) but WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN are not — inbound will be processed but bot replies cannot be sent');
  }

  // ALLOW_UNSIGNED_WEBHOOKS turns off webhook authentication and is honoured
  // only in development and test (src/utils/unsignedWebhooks.js). Set anywhere
  // else it does nothing, but it signals an install that expects unsigned
  // webhooks to work: say so loudly (TNB-24).
  const { unsignedWebhooksRequested } = require('../utils/unsignedWebhooks');
  if (unsignedWebhooksRequested() && !allowInsecureSecret && logger) {
    logger.error(`ALLOW_UNSIGNED_WEBHOOKS is set but ignored in NODE_ENV=${config.env}: payment and WhatsApp webhooks without a signing secret are rejected`);
  }

  // Database config: required in production
  const requiredDbVars = ['DB_HOST', 'DB_NAME'];
  for (const key of requiredDbVars) {
    if (!process.env[key]) {
      const msg = `${key} environment variable is not set`;
      if (isProduction) errors.push(msg); else warnings.push(msg);
    }
  }

  // Emit warnings
  for (const w of warnings) {
    if (logger) logger.warn(w);
  }

  // Abort on fatal errors. In production every collected error is fatal; outside
  // a dev/test sandbox the JWT-secret errors above are ALSO fatal (a non-prod
  // internet-exposed instance must not run with the forgeable default secret).
  if (errors.length > 0 && !allowInsecureSecret) {
    const message = 'Fatal configuration errors:\n  • ' + errors.join('\n  • ');
    throw new Error(message);
  }
}

config.validateEnv = validateEnv;
config.parseTrustProxy = parseTrustProxy;
config.weakSecretReason = weakSecretReason;

module.exports = config;
