// =============================================================================
// VigaBSS 5.0 — Role Routes
// =============================================================================

const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { runInPrimaryContext } = require('../utils/primaryContext');
const { validate } = require('../middleware/validate');
const { createRole, updateRole, assignPermission, setPermissions, setSimple, copyRole } = require('../middleware/schemas/roles');
const permissionAreas = require('../services/permissionAreas');
const db = require('../config/database');
const { ForbiddenError, ValidationError } = require('../utils/errors');
const auditLog = require('../services/auditLog');

const router = Router();

router.use(authenticate);
router.use(orgScope);
// Staff identities, groups and memberships are control-plane rows: auth and
// RBAC read them from the primary database, so manage them there even when
// the organization uses an isolated subscriber database (DB-07).
router.use((req, res, next) => runInPrimaryContext(() => next()));

// Groups and their permission lists have no organization_id: one edit applies
// in every organization that uses the group (migration 377). Every role and
// role-permission mutation therefore needs a global principal, the install
// operator or a system super_admin, acting interactively rather than through
// an API token (TNB-38).
function isGlobalPrincipal(user) {
  return Boolean(user?.hasGlobalOrganizationAccess) && !user?.apiTokenId;
}

function requireGlobalPrincipal(req, _res, next) {
  if (isGlobalPrincipal(req.user)) return next();
  return next(new ForbiddenError('Groups apply to every organization; only the install operator or a super administrator can change them'));
}

// List all roles
router.get('/', requirePermission('roles.view'), async (req, res, next) => {
  try {
    const { page = 1, limit = 50 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(Math.max(1, parseInt(limit, 10) || 50), 100);
    const offset = (pageNum - 1) * limitNum;

    const [rows] = await db.query(
      `SELECT * FROM roles WHERE deleted_at IS NULL ORDER BY name LIMIT ${limitNum} OFFSET ${offset}`,
    );
    const [countResult] = await db.query('SELECT COUNT(*) AS total FROM roles WHERE deleted_at IS NULL');
    const total = countResult[0].total;

    res.json({
      data: rows,
      meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
    });
  } catch (err) {
    next(err);
  }
});

// List the full catalogue of assignable permissions (for role editors).
// Declared before '/:id' so the literal path is not captured as an id.
router.get('/permissions', requirePermission('roles.view'), async (_req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT id, name AS slug, description, module FROM permissions ORDER BY module, name',
    );
    // Where each one sits in the simple editor (null area: not mapped yet).
    res.json({ data: rows.map((row) => ({ ...row, ...(permissionAreas.classify(row.slug) || { area: null, level: null }) })) });
  } catch (err) {
    next(err);
  }
});

// Get a single role with its permissions
router.get('/:id', requirePermission('roles.view'), async (req, res, next) => {
  try {
    const [roles] = await db.query('SELECT * FROM roles WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    if (!roles[0]) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }

    const [permissions] = await db.query(
      `SELECT p.id, p.name AS slug, p.description
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = ?
       ORDER BY p.name`,
      [req.params.id],
    );

    res.json({ data: { ...roles[0], permissions } });
  } catch (err) {
    next(err);
  }
});

// Create a role (user group). kind is required and 'admin' is rejected by
// the schema enum (src/middleware/schemas/roles.js) — see the comment there.
router.post('/', requirePermission('roles.manage'), requireGlobalPrincipal, validate(createRole, { strip: false }), async (req, res, next) => {
  try {
    const { name, description, kind } = req.body;
    const [result] = await db.query(
      'INSERT INTO roles (name, description, kind) VALUES (?, ?, ?)',
      [name, description, kind],
    );
    const [rows] = await db.query('SELECT * FROM roles WHERE id = ?', [result.insertId]);
    res.status(201).json({ data: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Update a role
router.put('/:id', requirePermission('roles.manage'), requireGlobalPrincipal, validate(updateRole, { strip: false }), async (req, res, next) => {
  try {
    const { name, description, kind } = req.body;

    const [existingRows] = await db.query('SELECT * FROM roles WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    const existing = existingRows[0];
    if (!existing) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }

    // CRITICAL: permission resolution joins roles BY NAME throughout RBAC
    // (User.getPermissions' organization_users/legacy-role branches,
    // #EFFECTIVE_PERMISSION_PREDICATE) — renaming a system role like 'admin'
    // would silently orphan every membership/legacy-role grant that keys on
    // that name. Changing which persona a system group mirrors (`kind`) is
    // just as destructive for the same reason. Description-only edits don't
    // touch either resolution path, so they stay allowed even for system
    // roles.
    if (existing.is_system) {
      if (name !== undefined && name !== existing.name) {
        return next(new ForbiddenError('System roles cannot be renamed'));
      }
      if (kind !== undefined && kind !== existing.kind) {
        return next(new ForbiddenError('The base persona (kind) of a system role cannot be changed'));
      }
    }

    // Defense in depth: updateRole's schema enum already excludes 'admin',
    // so this is currently unreachable over HTTP — but a non-system role
    // with kind 'admin' would mirror to the legacy RBAC bypass and ignore
    // its own permission list (migration 378), so re-check here too in case
    // the schema ever drifts.
    if (kind === 'admin' && !existing.is_system) {
      return next(new ForbiddenError('Only system roles may have kind admin'));
    }

    const nextName = name !== undefined ? name : existing.name;
    const nextDescription = description !== undefined ? description : existing.description;
    const nextKind = kind !== undefined ? kind : existing.kind;

    await db.query(
      'UPDATE roles SET name = ?, description = ?, kind = ? WHERE id = ? AND deleted_at IS NULL',
      [nextName, nextDescription, nextKind, req.params.id],
    );

    // A kind change re-bases every member's persona: refresh their users.role
    // mirror (drives the RBAC admin bypass, nav surface, technician dashboard)
    // and their non-owner membership rows, or members keep the OLD persona's
    // UI/bypass while the group claims the new one.
    if (nextKind !== existing.kind) {
      await db.query(
        'UPDATE users SET role = ? WHERE group_id = ? AND deleted_at IS NULL',
        [nextKind, req.params.id],
      );
      await db.query(
        `UPDATE organization_users ou
         JOIN users u ON u.id = ou.user_id AND u.deleted_at IS NULL
         SET ou.role = ?
         WHERE u.group_id = ? AND ou.deleted_at IS NULL AND ou.role != 'owner'`,
        [nextKind, req.params.id],
      );
    }

    const [rows] = await db.query('SELECT * FROM roles WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    res.json({ data: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Delete a role
router.delete('/:id', requirePermission('roles.manage'), requireGlobalPrincipal, async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT * FROM roles WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    const role = rows[0];
    if (!role) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }
    if (role.is_system) {
      return next(new ForbiddenError('System roles cannot be deleted'));
    }

    // A group with members can't be removed out from under them. Deliberately
    // counts SOFT-DELETED users too: a later restore would revive an account
    // whose group_id points at a dead group, and permission resolution would
    // silently fall back to the by-name legacy path. (Count-then-delete has a
    // benign race with concurrent assignment; the fk_users_group FK plus this
    // guard make the damage window negligible for an admin-only endpoint.)
    const [[{ cnt }]] = await db.query(
      'SELECT COUNT(*) AS cnt FROM users WHERE group_id = ?',
      [req.params.id],
    );
    if (Number(cnt) > 0) {
      return next(new ValidationError(
        `Cannot delete this group while ${cnt} user(s) still reference it — this count includes ARCHIVED users `
        + '(reassign their group from the Users page → Archived tab, no restore needed). Groups are global, so '
        + 'the count may also include users in other organizations; switch to that organization to reassign them',
      ));
    }

    // Nobody keeps a removed group as an extra one (migration 076).
    await db.query('DELETE FROM user_extra_groups WHERE role_id = ?', [req.params.id]);
    await db.query('UPDATE roles SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Permission-list edits (SEC-18, TNB-38)
// ---------------------------------------------------------------------------
// Only a global principal reaches these handlers (requireGlobalPrincipal), so
// system and admin-kind groups need no separate check, and there is no
// "may only grant what you hold" path left to enforce. Every change is
// audited.

async function loadPermissionEditableRole(req) {
  const [roleRows] = await db.query('SELECT * FROM roles WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
  return roleRows[0] || null;
}

async function rolePermissionRows(roleId) {
  const [rows] = await db.query(
    `SELECT p.id, p.name AS slug, p.description
     FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = ?
     ORDER BY p.name`,
    [roleId],
  );
  return rows;
}

// Transactional replace: a mid-flight failure of DELETE-then-INSERT would
// otherwise leave the group with ZERO permissions — and an empty live
// group is authoritative (getPermissions), instantly locking out every
// member while the response reports an error the caller may just retry.
async function replacePermissions(roleId, permissionIds) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute('DELETE FROM role_permissions WHERE role_id = ?', [roleId]);
    if (permissionIds.length > 0) {
      const placeholders = permissionIds.map(() => '(?, ?)').join(', ');
      const params = permissionIds.flatMap(id => [roleId, id]);
      await conn.execute(`INSERT INTO role_permissions (role_id, permission_id) VALUES ${placeholders}`, params);
    }
    await conn.commit();
  } catch (txErr) {
    await conn.rollback();
    throw txErr;
  } finally {
    conn.release();
  }
}

function auditPermissionChange(req, role, oldSlugs, newSlugs) {
  return auditLog.log({
    userId: req.user?.id,
    organizationId: req.orgId,
    action: 'update_permissions',
    tableName: 'roles',
    recordId: role.id,
    oldValues: { name: role.name, permissions: oldSlugs },
    newValues: { name: role.name, permissions: newSlugs },
  });
}

// Assign a permission to a role
router.post('/:id/permissions', requirePermission('roles.manage'), requireGlobalPrincipal, validate(assignPermission, { strip: false }), async (req, res, next) => {
  try {
    const role = await loadPermissionEditableRole(req);
    if (!role) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }
    const { permission_id } = req.body;
    const [permRows] = await db.query('SELECT id, name AS slug FROM permissions WHERE id = ?', [permission_id]);
    if (!permRows[0]) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Permission not found' } });
    }
    const before = await rolePermissionRows(role.id);
    await db.query(
      'INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
      [role.id, permission_id],
    );
    const rows = await rolePermissionRows(role.id);
    await auditPermissionChange(req, role, before.map(r => r.slug), rows.map(r => r.slug));
    res.status(201).json({ data: rows });
  } catch (err) {
    next(err);
  }
});

// Bulk-replace a role's entire permission set (used by the group editor UI
// instead of many single POST/DELETE round-trips).
router.put('/:id/permissions', requirePermission('roles.manage'), requireGlobalPrincipal, validate(setPermissions, { strip: false }), async (req, res, next) => {
  try {
    const role = await loadPermissionEditableRole(req);
    if (!role) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }

    const rawIds = Array.isArray(req.body.permission_ids) ? req.body.permission_ids : [];
    const requestedIds = [...new Set(rawIds.map(Number))];
    if (requestedIds.some(id => !Number.isInteger(id) || id <= 0)) {
      return next(new ValidationError('permission_ids must contain only positive integer ids'));
    }

    let requestedPerms = [];
    if (requestedIds.length > 0) {
      [requestedPerms] = await db.query(
        `SELECT p.id, p.name AS slug FROM permissions p WHERE p.id IN (${requestedIds.map(() => '?').join(',')})`,
        requestedIds,
      );
    }
    const foundIds = new Set(requestedPerms.map(p => p.id));
    const unknownIds = requestedIds.filter(id => !foundIds.has(id));
    if (unknownIds.length > 0) {
      return next(new ValidationError(`Unknown permission id(s): ${unknownIds.join(', ')}`));
    }

    const [currentRows] = await db.query(
      `SELECT p.id, p.name AS slug
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       WHERE rp.role_id = ?`,
      [req.params.id],
    );
    await replacePermissions(req.params.id, requestedIds);

    const rows = await rolePermissionRows(role.id);
    await auditPermissionChange(req, role, currentRows.map(r => r.slug).sort(), rows.map(r => r.slug));
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// The simple editor: one level per area plus the sensitive switches
// (services/permissionAreas.js). It reads and writes the same permission
// list as the detailed editor above; nothing else is stored.
// ---------------------------------------------------------------------------

// Groups the simple editor does not describe: admin-kind groups ignore their
// list (RBAC bypass), and the fenced logins are not staff roles.
const NOT_SIMPLE = new Set(['admin', 'super_admin', 'reseller_admin', 'collector', 'carrier']);

function simpleAvailable(role) {
  return !(role.is_system && NOT_SIMPLE.has(role.name)) && role.kind !== 'admin';
}

async function catalogueRows() {
  const [rows] = await db.query('SELECT id, name AS slug FROM permissions ORDER BY name');
  return rows;
}

router.get('/:id/simple', requirePermission('roles.view'), async (req, res, next) => {
  try {
    const role = await loadPermissionEditableRole(req);
    if (!role) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }
    const layout = { area_order: permissionAreas.AREAS, switch_order: permissionAreas.SWITCHES };
    if (!simpleAvailable(role)) {
      return res.json({ data: { available: false, ...layout, areas: null, switches: null } });
    }
    const held = (await rolePermissionRows(role.id)).map(r => r.slug);
    const catalogue = (await catalogueRows()).map(r => r.slug);
    res.json({ data: { available: true, ...layout, ...permissionAreas.describe(held, catalogue) } });
  } catch (err) {
    next(err);
  }
});

router.put('/:id/simple', requirePermission('roles.manage'), requireGlobalPrincipal, validate(setSimple), async (req, res, next) => {
  try {
    const role = await loadPermissionEditableRole(req);
    if (!role) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }
    if (!simpleAvailable(role)) {
      return next(new ForbiddenError('This group cannot be edited in the simple view'));
    }
    const areas = req.body.areas || {};
    const switches = req.body.switches || {};
    for (const [area, level] of Object.entries(areas)) {
      if (!permissionAreas.AREAS.includes(area)) return next(new ValidationError(`Unknown area: ${area}`));
      if (!['none', 'see', 'manage', 'custom'].includes(level)) return next(new ValidationError(`Unknown level for ${area}: ${level}`));
    }
    for (const [key, value] of Object.entries(switches)) {
      if (!permissionAreas.SWITCHES.includes(key)) return next(new ValidationError(`Unknown switch: ${key}`));
      if (value !== true && value !== false && value !== null) return next(new ValidationError(`Switch ${key} must be true, false or null`));
    }

    const current = await rolePermissionRows(role.id);
    const catalogue = await catalogueRows();
    const idBySlug = new Map(catalogue.map(r => [r.slug, r.id]));
    const wanted = permissionAreas.expand({ areas, switches }, catalogue.map(r => r.slug), current.map(r => r.slug));
    await replacePermissions(role.id, wanted.map(slug => idBySlug.get(slug)));

    const rows = await rolePermissionRows(role.id);
    await auditPermissionChange(req, role, current.map(r => r.slug).sort(), rows.map(r => r.slug));
    res.json({
      data: {
        available: true,
        area_order: permissionAreas.AREAS,
        switch_order: permissionAreas.SWITCHES,
        ...permissionAreas.describe(rows.map(r => r.slug), catalogue.map(r => r.slug)),
        permission_count: rows.length,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Copy a group to personalize it: a new, non-system group with the same
// persona and the same permission list. Built-in groups stay as shipped.
router.post('/:id/copy', requirePermission('roles.manage'), requireGlobalPrincipal, validate(copyRole), async (req, res, next) => {
  try {
    const role = await loadPermissionEditableRole(req);
    if (!role) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }
    if (!simpleAvailable(role)) {
      return next(new ForbiddenError('This group cannot be copied'));
    }
    const name = String(req.body.name || '').trim();
    const [taken] = await db.query('SELECT id FROM roles WHERE name = ? AND deleted_at IS NULL', [name]);
    if (taken[0]) {
      return next(new ValidationError('A group with that name already exists'));
    }
    const description = req.body.description !== undefined ? req.body.description : role.description;
    const [result] = await db.query(
      'INSERT INTO roles (name, description, kind) VALUES (?, ?, ?)',
      [name, description, role.kind],
    );
    await db.query(
      'INSERT INTO role_permissions (role_id, permission_id) SELECT ?, permission_id FROM role_permissions WHERE role_id = ?',
      [result.insertId, role.id],
    );
    const rows = await rolePermissionRows(result.insertId);
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'create',
      tableName: 'roles',
      recordId: result.insertId,
      newValues: { name, kind: role.kind, copied_from: role.name, permissions: rows.length },
    });
    const [created] = await db.query('SELECT * FROM roles WHERE id = ?', [result.insertId]);
    res.status(201).json({ data: created[0] });
  } catch (err) {
    next(err);
  }
});

// Remove a permission from a role
router.delete('/:id/permissions/:permissionId', requirePermission('roles.manage'), requireGlobalPrincipal, async (req, res, next) => {
  try {
    const role = await loadPermissionEditableRole(req);
    if (!role) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Role not found' } });
    }
    const before = await rolePermissionRows(role.id);
    const [result] = await db.query(
      'DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?',
      [role.id, req.params.permissionId],
    );
    if (result && result.affectedRows > 0) {
      const removed = String(req.params.permissionId);
      await auditPermissionChange(req, role, before.map(r => r.slug), before.filter(r => String(r.id) !== removed).map(r => r.slug));
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
