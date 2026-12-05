// =============================================================================
// VigaBSS 5.0 — Development Seed Script
// =============================================================================
// Inserts sample data for development/testing: an organization, admin user,
// a few clients, plans, and contracts. Safe to re-run — uses INSERT IGNORE.
//
// Development and tests only: it refuses NODE_ENV=production. The production
// installer used to run it, so every install got a "Demo ISP" tenant with
// admin@demo-isp.com, active 2025 contracts that were back-billed daily, and
// an active NAS with the secret 'testing123' (OPS-03). Production installs
// run src/scripts/bootstrap.js instead.
//
// Usage:  node src/scripts/seed.js
//         npm run seed
// =============================================================================

require('dotenv').config();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mysql = require('../config/mysqlDriver');
const db = require('../config/database');
const logger = require('../utils/logger').child({ script: 'seed' });
const product = require('../product');

// Keep the sample tenant out of the ordinary low-numbered organization space.
// Organization.create() reserves id=1 for the first real ISP created after
// installation; the demo's own child records may keep their familiar ids
// because they live in different tables.
const DEMO_ORGANIZATION_ID = 100;

async function seed() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('seed.js loads demo data and refuses NODE_ENV=production; use src/scripts/bootstrap.js');
  }
  const pool = mysql.createPool({
    ...db.baseConnectionConfig,
    waitForConnections: true,
    connectionLimit: 1,
    multipleStatements: true,
  });

  let conn;
  try {
    conn = await pool.getConnection();

    // A redeploy may run this seeder against an installation created before
    // the demo tenant moved from id=1 to id=100. Keep that existing tenant in
    // place instead of creating a second Demo ISP whose fixed-id child rows
    // would all be ignored. Fresh databases have no match and use id=100.
    const [existingDemoOrganizations] = await conn.execute(`
      SELECT id FROM organizations
      WHERE name = 'Demo ISP' AND deleted_at IS NULL
      ORDER BY (id = ?) DESC, id ASC
      LIMIT 1
    `, [DEMO_ORGANIZATION_ID]);
    const seedOrganizationId = existingDemoOrganizations[0]?.id || DEMO_ORGANIZATION_ID;

    // 1. Organization
    logger.info('Seeding organization...');
    await conn.execute(`
      INSERT IGNORE INTO organizations (id, name, locale, country, status)
      VALUES (?, 'Demo ISP', 'global', 'US', 'active')
    `, [seedOrganizationId]);

    // 2. Admin user — password is read from the ADMIN_PASSWORD env var (set by
    //    install.sh for production). When unset, a strong random password is
    //    generated and logged once — there is no well-known default. The
    //    plaintext is never stored; only the bcrypt hash is written to the DB.
    logger.info('Seeding admin user...');
    let adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword) {
      adminPassword = crypto.randomBytes(15).toString('base64') + 'A9!';
      logger.warn(`ADMIN_PASSWORD not set — generated a random admin password: ${adminPassword}`);
    }
    const passwordHash = await bcrypt.hash(adminPassword, 12);
    // is_install_operator: this account runs the box (migration 444). It is not
    // a tenant role and cannot be granted through the API — the column is
    // absent from User.fillable and from every validation schema — so a fresh
    // install has to be given it here, or the operator would find the update
    // and install-settings controls refusing them on their own machine.
    await conn.execute(`
      INSERT IGNORE INTO users (id, first_name, last_name, email, password_hash, role, group_id, organization_id, status, is_install_operator)
      VALUES (1, 'Admin', 'User', 'admin@demo-isp.com', ?, 'admin',
              (SELECT id FROM roles WHERE name = 'admin' AND deleted_at IS NULL LIMIT 1), ?, 'active', 1)
    `, [passwordHash, seedOrganizationId]);

    // Organization-user membership
    await conn.execute(`
      INSERT IGNORE INTO organization_users (organization_id, user_id, role)
      VALUES (?, 1, 'owner')
    `, [seedOrganizationId]);

    // 3. Sites
    logger.info('Seeding sites...');
    await conn.execute(`
      INSERT IGNORE INTO sites (id, organization_id, name, site_type, address, city, state, zip_code, country, status)
      VALUES
        (1, ?, 'Main Office', 'pop', '123 Network Ave', 'Austin', 'TX', '78701', 'US', 'active'),
        (2, ?, 'North Tower', 'tower', '456 Fiber Rd', 'Austin', 'TX', '78702', 'US', 'active')
    `, [seedOrganizationId, seedOrganizationId]);

    // 4. Plans
    logger.info('Seeding plans...');
    await conn.execute(`
      INSERT IGNORE INTO plans (id, organization_id, name, download_speed_mbps, upload_speed_mbps, price, currency, billing_cycle, status)
      VALUES
        (1, ?, 'Basic 50 Mbps',   50,  10,  29.99, 'MXN', 'monthly', 'active'),
        (2, ?, 'Standard 100 Mbps', 100, 25,  49.99, 'MXN', 'monthly', 'active'),
        (3, ?, 'Premium 300 Mbps',  300, 50,  79.99, 'MXN', 'monthly', 'active'),
        (4, ?, 'Business 500 Mbps', 500, 100, 149.99, 'MXN', 'monthly', 'active')
    `, Array(4).fill(seedOrganizationId));

    // 5. Clients
    logger.info('Seeding clients...');
    await conn.execute(`
      INSERT IGNORE INTO clients (id, organization_id, name, email, phone, client_type, status, city, state, country)
      VALUES
        (1, ?, 'John Doe',      'john@example.com',    '+15551234567', 'residential', 'active', 'Austin', 'TX', 'US'),
        (2, ?, 'Jane Smith',    'jane@example.com',    '+15559876543', 'residential', 'active', 'Austin', 'TX', 'US'),
        (3, ?, 'Acme Corp',     'billing@acme.com',    '+15555551234', 'business', 'active', 'Austin', 'TX', 'US'),
        (4, ?, 'Bob Wilson',    'bob@example.com',     '+15551112222', 'residential', 'active', 'Austin', 'TX', 'US'),
        (5, ?, 'Alice Johnson', 'alice@example.com',   '+15553334444', 'residential', 'active', 'Austin', 'TX', 'US')
    `, Array(5).fill(seedOrganizationId));

    // 6. Contracts
    logger.info('Seeding contracts...');
    await conn.execute(`
      INSERT IGNORE INTO contracts (id, organization_id, client_id, plan_id, site_id, start_date, status, connection_type)
      VALUES
        (1, ?, 1, 1, 1, '2025-01-01', 'active', 'pppoe'),
        (2, ?, 2, 2, 1, '2025-02-01', 'active', 'pppoe'),
        (3, ?, 3, 4, 2, '2025-01-15', 'active', 'static'),
        (4, ?, 4, 3, 1, '2025-03-01', 'active', 'pppoe'),
        (5, ?, 5, 1, 2, '2025-04-01', 'active', 'static')
    `, Array(5).fill(seedOrganizationId));

    // 7. Devices
    logger.info('Seeding devices...');
    await conn.execute(`
      INSERT IGNORE INTO devices (id, organization_id, site_id, category, name, ip_address, type, status, snmp_enabled)
      VALUES
        (1, ?, 1, 'pop', 'Core Router',     '10.0.0.1',   'router',  'online', 1),
        (2, ?, 1, 'pop', 'Access Switch 1', '10.0.0.2',   'switch',  'online', 1),
        (3, ?, 2, 'pop', 'North AP',        '10.0.1.1',   'ptmp_ap', 'online', 1),
        (4, ?, 2, 'pop', 'North OLT',       '10.0.1.2',   'olt',     'online', 1)
    `, Array(4).fill(seedOrganizationId));

    // 8. NAS (RADIUS) — inactive, with a random secret: a demo NAS must never
    //    answer RADIUS with a well-known shared secret.
    logger.info('Seeding NAS...');
    await conn.execute(`
      INSERT IGNORE INTO nas (id, organization_id, name, ip_address, secret, type, status)
      VALUES
        (1, ?, 'Main NAS', '10.0.0.1', ?, 'mikrotik', 'inactive')
    `, [seedOrganizationId, crypto.randomBytes(16).toString('hex')]);

    // 9. A couple of tickets
    logger.info('Seeding tickets...');
    await conn.execute(`
      INSERT IGNORE INTO tickets (id, organization_id, client_id, subject, description, status, priority)
      VALUES
        (1, ?, 1, 'Slow internet speeds', 'Customer reports download speed below 20 Mbps during peak hours', 'open', 'high'),
        (2, ?, 3, 'New office connection', 'Need to set up a second connection at the new Acme Corp office', 'open', 'medium')
    `, [seedOrganizationId, seedOrganizationId]);

    logger.info('Seed data inserted successfully.');
    logger.info({ email: 'admin@demo-isp.com' }, 'Demo admin account ready');
  } finally {
    if (conn) conn.release();
    await pool.end();
    await db.close();
  }
}

// Run when invoked directly
if (require.main === module) {
  logger.info(`${product.displayName} — Seeding development data...`);
  seed()
    .then(() => {
      logger.info('Done.');
      process.exit(0);
    })
    .catch(err => {
      logger.error({ err }, 'Seed failed');
      process.exit(1);
    });
}

module.exports = { seed, DEMO_ORGANIZATION_ID };
