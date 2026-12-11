'use strict';
// =============================================================================
// VigaBSS 5.0 — a service area's boundary is read as GeoJSON
// =============================================================================
// The boundary is a POLYGON column. Read with SELECT *, it reached the client
// in the database driver's own shape, which no screen could draw and which is
// not what a create or an update takes. Every read now returns GeoJSON.
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(), queryReplica: jest.fn(), execute: jest.fn(),
  getConnection: jest.fn(), close: jest.fn(), pool: { end: jest.fn() },
}));

const db = require('../src/config/database');
const ServiceArea = require('../src/models/ServiceArea');

const square = { type: 'Polygon', coordinates: [[[-99.2, 19.3], [-99.1, 19.3], [-99.1, 19.4], [-99.2, 19.4], [-99.2, 19.3]]] };
const rawRow = (id) => ({ id, organization_id: 1, name: `Area ${id}`, boundary: [[{ x: 19.3, y: -99.2 }]] });

function wire(shapes) {
  db.query.mockImplementation(async (sql) => (/ST_AsGeoJSON/.test(sql) ? [shapes] : [[rawRow(3), rawRow(4)]]));
}
const shapeQuery = () => db.query.mock.calls.find(([sql]) => /ST_AsGeoJSON/.test(sql));

beforeEach(() => jest.clearAllMocks());

describe('ServiceArea boundary', () => {
  it('lists every area with its boundary as GeoJSON, from one extra query', async () => {
    // The driver decodes the JSON type; another driver hands back a string.
    wire([{ id: 3, boundary: square }, { id: 4, boundary: JSON.stringify(square) }]);
    const rows = await ServiceArea.findAll({ orgId: 1 });
    expect(rows.map((row) => row.boundary)).toEqual([square, square]);
    expect(db.query.mock.calls.filter(([sql]) => /ST_AsGeoJSON/.test(sql))).toHaveLength(1);
    expect(shapeQuery()[1]).toEqual([3, 4]);
  });

  it('returns one area with its boundary as GeoJSON', async () => {
    wire([{ id: 3, boundary: square }]);
    const row = await ServiceArea.findById(3, 1);
    expect(row.boundary).toEqual(square);
  });

  it('reads the boundary on the same connection as the row inside a transaction', async () => {
    const exec = jest.fn(async (sql) => (/ST_AsGeoJSON/.test(sql) ? [[{ id: 3, boundary: square }]] : [[rawRow(3)]]));
    const row = await ServiceArea.findById(3, 1, { exec });
    expect(row.boundary).toEqual(square);
    expect(exec).toHaveBeenCalledTimes(2);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('asks for no shapes when nothing was found', async () => {
    db.query.mockResolvedValue([[]]);
    expect(await ServiceArea.findById(9, 1)).toBeNull();
    expect(await ServiceArea.findAll({ orgId: 1 })).toEqual([]);
    expect(shapeQuery()).toBeUndefined();
  });
});
