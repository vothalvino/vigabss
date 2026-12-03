// =============================================================================
// VigaBSS 5.0 — PacProvider Model
// =============================================================================

const BaseModel = require('./BaseModel');

class PacProvider extends BaseModel {
  static get tableName() { return 'pac_providers'; }

  static get fillable() {
    return [
      'organization_id', 'provider_name', 'label', 'environment', 'seal_mode', 'priority', 'username_encrypted',
      'password_encrypted', 'token_encrypted', 'api_url', 'is_default', 'status', 'ip_restricted',
    ];
  }

  static get hasOrgScope() { return true; }

  static get softDelete() { return true; }
}

module.exports = PacProvider;
