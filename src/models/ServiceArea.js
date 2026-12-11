// =============================================================================
// VigaBSS 5.0 — ServiceArea Model
// =============================================================================

const BaseModel = require('./BaseModel');
const db = require('../config/database');

// The boundary column is a POLYGON. Read as is, it reaches the client in
// the driver's own shape, which no screen can draw. Every read hands it
// out as GeoJSON instead, the same shape a create or an update takes.
// The rows come from the scoped finders below; this only adds their shapes.
async function withGeoJson(rows, exec) {
  const list = rows.filter(Boolean);
  if (!list.length) return rows;
  const [shapes] = await (exec || db.query.bind(db))(
    `SELECT id, ST_AsGeoJSON(boundary) AS boundary FROM service_areas WHERE id IN (${list.map(() => '?').join(', ')})`,
    list.map((row) => row.id),
  );
  const byId = new Map((Array.isArray(shapes) ? shapes : []).map((shape) => [
    Number(shape.id), typeof shape.boundary === 'string' ? JSON.parse(shape.boundary) : (shape.boundary ?? null),
  ]));
  for (const row of list) row.boundary = byId.get(Number(row.id)) ?? null;
  return rows;
}

class ServiceArea extends BaseModel {
  static get tableName() { return 'service_areas'; }

  static get fillable() {
    return [
      'organization_id', 'site_id', 'name', 'description', 'boundary',
      'color', 'status',
    ];
  }

  static get hasOrgScope() { return true; }

  static get softDelete() { return true; }

  static async findById(id, orgId, opts = {}) {
    const [row] = await withGeoJson([await super.findById(id, orgId, opts)], opts.exec);
    return row;
  }

  static async findByIdIncludingDeleted(id, orgId) {
    const [row] = await withGeoJson([await super.findByIdIncludingDeleted(id, orgId)]);
    return row;
  }

  static async findAll(options) {
    return withGeoJson(await super.findAll(options));
  }
}

module.exports = ServiceArea;
