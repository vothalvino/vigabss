// =============================================================================
// VigaBSS 5.0 — Asset Route Tests (§14)
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

jest.mock('../src/utils/logger', () => ({
  info: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  debug: jest.fn(),
  child: jest.fn().mockReturnThis(),
}));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const db = require('../src/config/database');
const app = require('../src/app');

function adminToken() {
  return jwt.sign(
    { sub: 1, email: 'admin@test.com', role: 'admin', orgId: 10 },
    config.jwt.secret,
    { expiresIn: '1h' },
  );
}

const sampleAsset = {
  id: 1,
  organization_id: 10,
  asset_tag: 'AST-001',
  barcode: 'AST-00000001',
  name: 'EdgeRouter X #1',
  category: 'router',
  manufacturer: 'Ubiquiti',
  model: 'ER-X',
  serial_number: 'SN123456',
  inventory_item_id: 1,
  warehouse_id: 1,
  vendor_id: 1,
  purchase_order_id: null,
  lifecycle_status: 'in_stock',
  purchase_date: '2024-01-01',
  purchase_cost: '99.00',
  warranty_expires_at: '2027-01-01',
  warranty_notes: null,
  depreciation_method: 'straight_line',
  useful_life_months: 60,
  salvage_value: '10.00',
  disposed_at: null,
  disposal_reason: null,
  disposal_notes: null,
  notes: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  deleted_at: null,
};

function mockDbDefault() {
  db.query.mockImplementation((sql) => {
    // Auth: user lookup — SELECT from users (WHERE id = ?, not asset tables)
    if (typeof sql === 'string' && sql.includes('WHERE id = ?') &&
        !sql.includes('assets') && !sql.includes('asset_assignments')) {
      return Promise.resolve([[{ id: 1, email: 'admin@test.com', role: 'admin', status: 'active', organization_id: 10 }]]);
    }
    // RBAC permissions check
    if (typeof sql === 'string' && (sql.includes('permissions') || sql.includes('role_permissions'))) {
      return Promise.resolve([[{ id: 1, name: 'assets.view' }]]);
    }
    // Audit log INSERT
    if (typeof sql === 'string' && sql.includes('INSERT INTO audit_logs')) {
      return Promise.resolve([{ insertId: 99 }]);
    }
    // asset_assignments queries
    if (typeof sql === 'string' && sql.includes('asset_assignments')) {
      if (sql.includes('INSERT INTO')) return Promise.resolve([{ insertId: 1 }]);
      if (sql.includes('UPDATE')) return Promise.resolve([{ affectedRows: 1 }]);
      return Promise.resolve([[{ id: 1, asset_id: 1, organization_id: 10, client_id: 1, assigned_at: '2026-01-01T00:00:00.000Z', returned_at: null }]]);
    }
    // rma_requests queries
    if (typeof sql === 'string' && sql.includes('rma_requests')) {
      return Promise.resolve([[]]);
    }
    // inventory_items queries (getLowStockItems uses JOIN to inventory_items)
    if (typeof sql === 'string' && sql.includes('inventory_items')) {
      return Promise.resolve([[]]);
    }
    // inventory_stock queries
    if (typeof sql === 'string' && sql.includes('inventory_stock')) {
      return Promise.resolve([[]]);
    }
    // assets table queries
    if (typeof sql === 'string' && sql.includes('assets')) {
      if (sql.includes('INSERT INTO')) return Promise.resolve([{ insertId: 1 }]);
      if (sql.includes('UPDATE')) return Promise.resolve([{ affectedRows: 1 }]);
      if (sql.includes('DELETE')) return Promise.resolve([{ affectedRows: 1 }]);
      // getStats query — COUNT(*) + SUM(...)
      if (sql.includes('COUNT(*)') || sql.includes('SUM(')) {
        return Promise.resolve([[{ total: 5, in_stock: 3, assigned: 1, deployed: 1, maintenance: 0, rma: 0, disposed: 0, warranty_expired: 0, warranty_expiring_soon: 0 }]]);
      }
      return Promise.resolve([[sampleAsset]]);
    }
    return Promise.resolve([[]]);
  });
}

describe('GET /api/v1/assets', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('returns 200 with asset list', async () => {
    const res = await request(app)
      .get('/api/v1/assets')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
  });
});

describe('GET /api/v1/assets/stats', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('returns 200 with aggregate stats', async () => {
    const res = await request(app)
      .get('/api/v1/assets/stats')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('total');
    expect(res.body.data).toHaveProperty('in_stock');
  });
});

describe('GET /api/v1/assets/low-stock', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('returns 200 with low-stock items', async () => {
    const res = await request(app)
      .get('/api/v1/assets/low-stock')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
  });
});

describe('POST /api/v1/assets/scan', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('returns 200 when barcode matches an asset', async () => {
    const res = await request(app)
      .post('/api/v1/assets/scan')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ barcode: 'AST-00000001' });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('barcode', 'AST-00000001');
  });

  it('returns 404 when no asset matches barcode', async () => {
    db.query.mockImplementation((sql) => {
      if (typeof sql === 'string' && sql.includes('WHERE id = ?') && !sql.includes('assets')) {
        return Promise.resolve([[{ id: 1, email: 'admin@test.com', role: 'admin', status: 'active', organization_id: 10 }]]);
      }
      if (typeof sql === 'string' && (sql.includes('permissions') || sql.includes('role_permissions'))) {
        return Promise.resolve([[{ id: 1, name: 'assets.scan' }]]);
      }
      if (typeof sql === 'string' && sql.includes('INSERT INTO audit_logs')) {
        return Promise.resolve([{ insertId: 99 }]);
      }
      // Return empty for all asset queries — triggers 404 in findByBarcode
      return Promise.resolve([[]]);
    });
    const res = await request(app)
      .post('/api/v1/assets/scan')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ barcode: 'NONEXISTENT' });
    expect(res.status).toBe(404);
  });
});

describe('GET /api/v1/assets/:id', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('returns 200 with asset details', async () => {
    const res = await request(app)
      .get('/api/v1/assets/1')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('serial_number', 'SN123456');
  });
});

describe('POST /api/v1/assets', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('creates an asset and returns 201', async () => {
    const res = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ name: 'EdgeRouter X #2', category: 'router', serial_number: 'SN654321' });
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('data');
  });

  it('returns 422 when name is missing', async () => {
    const res = await request(app)
      .post('/api/v1/assets')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ category: 'router' });
    expect(res.status).toBe(422);
  });
});

describe('GET /api/v1/assets/:id/barcode', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('returns 200 with barcode data', async () => {
    const res = await request(app)
      .get('/api/v1/assets/1/barcode')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('barcode_payload');
    expect(res.body.data).toHaveProperty('format', 'qr');
    // A QR image of the code, ready to print on a label.
    expect(res.body.data.svg).toMatch(/^<svg[\s\S]*<\/svg>\s*$/);
  });
});

describe('GET /api/v1/assets/:id/depreciation', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('returns 200 with depreciation data', async () => {
    const res = await request(app)
      .get('/api/v1/assets/1/depreciation')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('method');
    expect(res.body.data).toHaveProperty('book_value');
  });
});

describe('POST /api/v1/assets/:id/assign', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('assigns asset to client and returns 201', async () => {
    const res = await request(app)
      .post('/api/v1/assets/1/assign')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ client_id: 5, notes: 'Assigned to client' });
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('data');
  });
});

describe('POST /api/v1/assets/:id/dispose', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('disposes asset and returns 200', async () => {
    const res = await request(app)
      .post('/api/v1/assets/1/dispose')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ disposal_reason: 'damaged', disposal_notes: 'Water damage' });
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    // Nobody holds a disposed asset.
    const call = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('UPDATE asset_assignments'));
    expect(call[0]).toMatch(/WHERE asset_id = \? AND organization_id <=> \? AND returned_at IS NULL/);
    expect(call[1].slice(1)).toEqual([1, 10]);
  });

  it('returns 422 when disposal_reason is missing', async () => {
    const res = await request(app)
      .post('/api/v1/assets/1/dispose')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({});
    expect(res.status).toBe(422);
  });
});

describe('GET /api/v1/assets/:id/assignments', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });

  it('returns 200 with assignment history', async () => {
    const res = await request(app)
      .get('/api/v1/assets/1/assignments')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
  });
});

describe('finding assets: search, filters and scanned codes', () => {
  beforeEach(() => { mockDbDefault(); });
  afterEach(() => { jest.clearAllMocks(); });
  const assetSql = (needle) => db.query.mock.calls.filter(([sql]) => typeof sql === 'string' && sql.includes('FROM assets') && sql.includes(needle));

  it('searches name, tag, serial, barcode and model inside the organization, with the filters', async () => {
    const res = await request(app)
      .get('/api/v1/assets?search=hap_%25&category=router&lifecycle_status=in_stock&limit=500')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body.meta).toMatchObject({ page: 1, limit: 100 });
    const [sql, params] = assetSql('LIKE').find(([s]) => !s.includes('COUNT(*)'));
    expect(sql).toMatch(/organization_id <=> \?/);
    expect(sql).toMatch(/deleted_at IS NULL/);
    for (const column of ['name', 'asset_tag', 'serial_number', 'barcode', 'model']) expect(sql).toContain(`a.${column} LIKE ?`);
    expect(sql).toContain('category = ?');
    expect(sql).toContain('lifecycle_status = ?');
    // % and _ typed by the person are those characters, not wildcards.
    expect(params).toEqual([10, ...Array(5).fill('%hap\\_\\%%'), 'router', 'in_stock']);
  });

  it('leaves the plain list alone when nothing is searched', async () => {
    const res = await request(app)
      .get('/api/v1/assets?search=&lifecycle_status=in_stock')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(assetSql('LIKE')).toHaveLength(0);
  });

  it('a scanned code is matched as a barcode, an asset tag, a serial number or a printed label', async () => {
    await request(app)
      .post('/api/v1/assets/scan')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ barcode: ' ast-00000012 ' });
    const [sql, params] = assetSql('asset_tag = ?')[0];
    expect(sql).toMatch(/organization_id <=> \?/);
    expect(sql).toContain('barcode = ? OR asset_tag = ? OR serial_number = ? OR (barcode IS NULL AND id = ?)');
    expect(params.slice(0, 5)).toEqual([10, 'ast-00000012', 'ast-00000012', 'ast-00000012', 12]);
  });

  it('a scanned asset says who holds it, within the organization', async () => {
    const res = await request(app)
      .post('/api/v1/assets/scan')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ barcode: 'SN12345' });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('held_by_client_id');
    const holders = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('FROM asset_assignments aa'));
    expect(holders[0]).toMatch(/aa\.organization_id <=> \? AND aa\.returned_at IS NULL/);
    expect(holders[1][0]).toBe(10);
  });

  it('a code that is not a label code matches no asset by id', async () => {
    await request(app)
      .post('/api/v1/assets/scan')
      .set('Authorization', `Bearer ${adminToken()}`)
      .set('X-Org-Id', '10')
      .send({ barcode: 'SN12345' });
    expect(assetSql('asset_tag = ?')[0][1][4]).toBe(0);
  });
});

describe('who holds an asset', () => {
  afterEach(() => { jest.clearAllMocks(); });
  const holder = { asset_id: 1, client_id: 5, device_id: null, assigned_at: '2026-05-01T00:00:00Z', client_name: 'Ana', device_name: null };
  function mockWithHolder(assets) {
    mockDbDefault();
    const base = db.query.getMockImplementation();
    db.query.mockImplementation((sql, params) => {
      if (typeof sql === 'string' && sql.includes('FROM asset_assignments aa') && sql.includes('aa.asset_id IN (')) return Promise.resolve([[holder]]);
      if (assets && typeof sql === 'string' && sql.includes('FROM assets a ')) return Promise.resolve(sql.includes('COUNT(*)') ? [[{ total: assets.length }]] : [assets]);
      return base(sql, params);
    });
  }
  const holderSql = () => db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('aa.asset_id IN ('));

  it('the list says who holds each asset, reading names inside the organization', async () => {
    mockWithHolder();
    const res = await request(app).get('/api/v1/assets').set('Authorization', `Bearer ${adminToken()}`).set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    const first = res.body.data.find((row) => row.id === 1);
    expect(first).toMatchObject({ held_by_client_id: 5, held_by_client_name: 'Ana', held_by_device_id: null, held_since: '2026-05-01T00:00:00Z' });
    for (const row of res.body.data.filter((r) => r.id !== 1)) expect(row.held_by_client_id).toBeNull();
    const [sql, params] = holderSql();
    expect(sql).toMatch(/aa\.organization_id <=> \?/);
    expect(sql).toMatch(/aa\.returned_at IS NULL/);
    expect(sql).toMatch(/c\.organization_id <=> aa\.organization_id/);
    expect(sql).toMatch(/d\.organization_id <=> aa\.organization_id/);
    // One placeholder per asset: an array bound to a single ? is not expanded.
    expect(params).toEqual([10, ...res.body.data.map((row) => row.id)]);
    expect(sql.match(/aa\.asset_id IN \(([^)]*)\)/)[1].split(',')).toHaveLength(res.body.data.length);
  });

  it('lists what one client holds now', async () => {
    mockWithHolder([{ id: 1, organization_id: 10, name: 'hAP', lifecycle_status: 'assigned' }]);
    const res = await request(app).get('/api/v1/assets?held_by_client_id=5').set('Authorization', `Bearer ${adminToken()}`).set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([expect.objectContaining({ id: 1, held_by_client_name: 'Ana' })]);
    const [sql, params] = db.query.mock.calls.find(([s]) => typeof s === 'string' && s.includes('FROM assets a ') && !s.includes('COUNT(*)'));
    expect(sql).toMatch(/aa\.returned_at IS NULL AND aa\.client_id = \?/);
    expect(sql).toMatch(/aa\.organization_id <=> a\.organization_id/);
    expect(params).toEqual([10, 5]);
  });

  it('lists the assets recorded as one inventory item, and names the item', async () => {
    mockWithHolder([{ id: 1, organization_id: 10, name: 'hAP', lifecycle_status: 'assigned', inventory_item_id: 30 }]);
    const base = db.query.getMockImplementation();
    db.query.mockImplementation((sql, params) => (typeof sql === 'string' && sql.includes('FROM inventory_items WHERE')
      ? Promise.resolve([[{ id: 30, name: 'LiteBeam 5AC' }]]) : base(sql, params)));
    const res = await request(app).get('/api/v1/assets?inventory_item_id=30').set('Authorization', `Bearer ${adminToken()}`).set('X-Org-Id', '10');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([expect.objectContaining({ id: 1, inventory_item_id: 30, inventory_item_name: 'LiteBeam 5AC' })]);
    const [sql, params] = db.query.mock.calls.find(([s]) => typeof s === 'string' && s.includes('FROM assets a ') && !s.includes('COUNT(*)'));
    expect(sql).toMatch(/a\.inventory_item_id = \?/);
    expect(params).toEqual([10, 30]);
    const [nameSql, nameParams] = db.query.mock.calls.find(([s]) => typeof s === 'string' && s.includes('FROM inventory_items WHERE'));
    expect(nameSql).toMatch(/organization_id <=> \?/);
    expect(nameParams).toEqual([10, 30]);
  });

  it('refuses an inventory item that is not an id', async () => {
    mockWithHolder();
    const res = await request(app).get('/api/v1/assets?inventory_item_id=abc').set('Authorization', `Bearer ${adminToken()}`).set('X-Org-Id', '10');
    expect(res.status).toBe(422);
  });

  it('refuses a holder that is not an id', async () => {
    mockWithHolder();
    const res = await request(app).get('/api/v1/assets?held_by_client_id=abc').set('Authorization', `Bearer ${adminToken()}`).set('X-Org-Id', '10');
    expect(res.status).toBe(422);
  });
});
