// The MySQL driver wrapper: a connection without TLS may fetch the server's
// public key only when the database is on this machine (src/config/mysqlDriver.js).

const fs = require('fs');
const path = require('path');

jest.mock('mysql2/promise', () => ({
  createPool: jest.fn((options) => ({ options })),
  createConnection: jest.fn(async (options) => ({ options })),
  format: () => 'formatted',
}));
const driver = require('../src/config/mysqlDriver');

describe('the MySQL driver wrapper', () => {
  test('a database on this machine may be asked for its key', () => {
    for (const host of ['db-primary', 'db-replica', 'localhost', '127.0.0.1', '::1', undefined]) {
      expect(driver.withKeyRetrieval({ host }).allowPublicKeyRetrieval).toBe(true);
    }
    expect(driver.withKeyRetrieval({ socketPath: '/run/mysqld/mysqld.sock', host: 'db.example.com' }).allowPublicKeyRetrieval).toBe(true);
  });

  test('a database on another machine is not', () => {
    for (const host of ['db.example.com', '203.0.113.9', '10.0.0.5', '2001:db8::5']) {
      expect(driver.withKeyRetrieval({ host })).not.toHaveProperty('allowPublicKeyRetrieval');
    }
  });

  test('a connection over TLS, or one that chose for itself, is left as given', () => {
    expect(driver.withKeyRetrieval({ host: 'db-primary', ssl: {} })).not.toHaveProperty('allowPublicKeyRetrieval');
    expect(driver.withKeyRetrieval({ host: 'db-primary', allowPublicKeyRetrieval: false }).allowPublicKeyRetrieval).toBe(false);
  });

  test('pools and connections get the option, and the rest of the driver is passed through', async () => {
    expect(driver.createPool({ host: 'db-primary' }).options.allowPublicKeyRetrieval).toBe(true);
    expect((await driver.createConnection({ host: 'db.example.com' })).options).toEqual({ host: 'db.example.com' });
    expect(driver.format()).toBe('formatted');
  });

  test('nothing else in src loads the driver directly', () => {
    const offenders = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js') && !full.endsWith(path.join('config', 'mysqlDriver.js'))
          && /require\(['"]mysql2(\/promise)?['"]\)/.test(fs.readFileSync(full, 'utf8'))) offenders.push(full);
      }
    };
    walk(path.join(__dirname, '..', 'src'));
    expect(offenders).toEqual([]);
  });
});
