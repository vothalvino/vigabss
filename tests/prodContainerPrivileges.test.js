'use strict';

const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..');

function readCompose(name) {
  return yaml.load(fs.readFileSync(path.join(ROOT, name), 'utf8'));
}

describe('production container least privilege', () => {
  const base = readCompose('docker-compose.prod.yml');
  const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');

  test('the default app uses the image non-root user without added capabilities', () => {
    const app = base.services.app;
    expect(app).not.toHaveProperty('user');
    expect(app).not.toHaveProperty('cap_add');
    // Both are namespaced sysctls of the app's own network namespace: the
    // WireGuard hub forwards there (IPv6 only when WG_IPV6 is on).
    expect(app.sysctls).toEqual({ 'net.ipv4.ip_forward': '1', 'net.ipv6.conf.all.forwarding': '1' });
    // IPv6 on the hub's network is opt-in.
    expect(base.networks.frontend.enable_ipv6).toBe('${WG_IPV6:-false}');
    expect(app.environment.WG_SERVER_ENABLED).toBe('false');
    expect(app.volumes).not.toContain('wg_keys:/etc/wireguard');
    expect(app.volumes).toContain('wg_runtime:/run/vigabss-wireguard:ro');
    // The vigabss user, by its fixed uid (numeric so runAsNonRoot can check it).
    expect(dockerfile).toMatch(/useradd --system --uid 10001 --gid vigabss --no-create-home vigabss\n/);
    expect(dockerfile).toMatch(/\nUSER 10001:10001\n/);
  });

  test('only the isolated helper receives the one required capability', () => {
    const helper = base.services['wireguard-helper'];
    expect(helper.user).toBe('0:0');
    expect(helper.cap_drop).toEqual(['ALL']);
    expect(helper.cap_add).toEqual(['NET_ADMIN']);
    expect(helper.security_opt).toContain('no-new-privileges:true');
    expect(helper.read_only).toBe(true);
    expect(helper.network_mode).toBe('service:app');
    expect(helper.volumes).toContain('wg_keys:/etc/wireguard');
  });

  test('the helper receives no application or data-service credentials', () => {
    const helper = base.services['wireguard-helper'];
    expect(helper).not.toHaveProperty('env_file');
    for (const key of [
      'DB_HOST', 'DB_PASSWORD', 'REDIS_URL', 'REDIS_PASSWORD',
      'JWT_SECRET', 'ENCRYPTION_KEY',
    ]) {
      expect(helper.environment).not.toHaveProperty(key);
    }
  });

  test('GenieACS runs unprivileged, unpublished, and with only its own database password', () => {
    const genie = base.services.genieacs;
    const db = base.services['genieacs-db'];
    expect(genie).not.toHaveProperty('user');
    expect(genie.cap_drop).toEqual(['ALL']);
    expect(genie).not.toHaveProperty('cap_add');
    expect(genie.read_only).toBe(true);
    expect(genie.network_mode).toBe('service:app');
    expect(genie).not.toHaveProperty('ports');
    expect(genie).not.toHaveProperty('env_file');
    expect(Object.keys(genie.environment).sort()).toEqual(['GENIEACS_DB_HOST', 'GENIEACS_DB_PASSWORD', 'NODE_ENV']);
    expect(db).not.toHaveProperty('ports');
    expect(db.networks).toEqual(['backend']);
    expect(base.services.app.environment.GENIEACS_DB_PASSWORD).toBe('');
    expect(base.services.app.environment.TR069_SERVER).toBe('genieacs');
    // Its API asks nobody for a login: every part listens on loopback only.
    const start = fs.readFileSync(path.join(ROOT, 'genieacs/start.js'), 'utf8');
    expect(start).toContain("const LOOPBACK = '127.0.0.1';");
    expect(start).toContain('env[`GENIEACS_${key}_INTERFACE`] = LOOPBACK;');
  });

  test('MySQL and Redis remain internal and are never published on the host', () => {
    expect(base.networks.backend.internal).toBe(true);
    for (const serviceName of ['db-primary', 'db-replica', 'redis']) {
      expect(base.services[serviceName].networks).toContain('backend');
      expect(base.services[serviceName]).not.toHaveProperty('ports');
    }
  });
});
