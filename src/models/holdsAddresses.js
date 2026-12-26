'use strict';
// =============================================================================
// VigaBSS — models whose rows use network addresses
// =============================================================================
// `class Device extends holdsAddresses(BaseModel, 'device')`: saving a row
// registers its addresses for its organization, or refuses with 409 when
// another organization has them (src/services/addressRegistryService.js).
// =============================================================================

const registry = require('../services/addressRegistryService');

const holdsAddresses = (Base, source) => class extends Base {
  static create(data) {
    return registry.guard({
      source, organizationId: data.organization_id, row: data, write: () => super.create(data),
    });
  }

  static async update(id, data, orgId, opts = {}) {
    const write = () => super.update(id, data, orgId, opts);
    if (!orgId || !registry.touchesAddresses(source, data)) return write();
    const old = await super.findById(id, orgId, { exec: opts.exec });
    if (!old) return write();
    const given = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
    return registry.guard({ source, organizationId: orgId, row: { ...old, ...given }, old, write });
  }

  static async restore(id, orgId, opts = {}) {
    const write = () => super.restore(id, orgId, opts);
    const row = orgId ? await super.findByIdIncludingDeleted(id, orgId) : null;
    if (!row) return write();
    return registry.guard({ source, organizationId: orgId, row, write });
  }

  static async delete(id, orgId, opts = {}) {
    const result = await super.delete(id, orgId, opts);
    await registry.forget({ source, organizationId: orgId, id });
    return result;
  }
};

module.exports = holdsAddresses;
