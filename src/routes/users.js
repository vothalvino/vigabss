// =============================================================================
// VigaBSS 5.0 — User Routes
// =============================================================================

const { Router } = require('express');
const User = require('../models/User');
const { revokeUserSessions } = require('../services/sessionRevocation');
const { sanitizeUser } = require('../utils/userSanitize');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { runInPrimaryContext } = require('../utils/primaryContext');
const { restrictRoleAssignment } = require('../middleware/restrictRoleAssignment');
const { validate } = require('../middleware/validate');
const { createUser, updateUser, patchUser, setArchivedGroup } = require('../middleware/schemas/users');
const { hashPasswordField } = require('../middleware/hashPassword');
const userTunnelService = require('../services/userTunnelService');
const auditLog = require('../services/auditLog');
const { ValidationError, ForbiddenError } = require('../utils/errors');

const {
  hasGlobalOrganizationAccess,
  isSuperAdminUser,
} = require('../services/globalOrganizationAccess');
const { isInstallOperator, isInstallOperatorUser } = require('../services/installOperator');
const { isCarrierGroup } = require('../services/carrierAccount');
const { lookupBinding } = require('../middleware/resellerScope');

const router = Router();

async function assertCanManageGlobalIdentity(req, target) {
  if (!target || Number(target.id) === Number(req.user?.id)) return;
  if (await isInstallOperatorUser(target) && !await isInstallOperator(req)) {
    throw new ForbiddenError(
      'This account runs the installation; only the install operator can archive or restore it.',
    );
  }
  if (await isSuperAdminUser(target) && !await hasGlobalOrganizationAccess(req)) {
    throw new ForbiddenError(
      'Only the install operator or a super administrator can archive or restore a super administrator account.',
    );
  }
}

/**
 * A user is never both a reseller login and a carrier (migration 005): the
 * fence would refuse it both apps. PUT /resellers/:id/users/:userId refuses
 * to bind a carrier; this is the other direction, refusing the carrier group
 * to a user bound to a reseller in its home organization or any organization
 * it belongs to (the binding lives beside `resellers`, in each
 * organization's own database).
 */
async function assertCarrierNotResellerBound(target, groupId) {
  if (!target || groupId === undefined || groupId === null) return;
  if (!(await isCarrierGroup(groupId))) return;
  const orgIds = new Set();
  if (target.organization_id) orgIds.add(Number(target.organization_id));
  for (const org of (await User.getOrganizations(target.id)) || []) orgIds.add(Number(org.id));
  for (const orgId of orgIds) {
    if (!Number.isInteger(orgId) || orgId < 1) continue;
    if (await lookupBinding(target.id, orgId)) {
      throw new ValidationError(
        'This user is a reseller (Punto de Venta) login and cannot also be a carrier; unbind it from its reseller first',
      );
    }
  }
}

/**
 * Sync a staff user's organization access + membership-role mirror after a
 * create/update. `organization_ids` is not a users column (fillable drops it);
 * it drives organization_users rows instead. When only the group changed, the
 * existing membership rows get re-stamped with the new group's kind so
 * getOrgRole()/requireRole()/WG scoping agree with the new group.
 */
async function syncUserOrgAccess(user, req) {
  const ids = req.body?.organization_ids;
  if (Array.isArray(ids) && ids.length > 0) {
    // Organization access is installation-level identity administration.
    // restrictRoleAssignment rejects ordinary tenant admins before the write;
    // keep this second check beside the authorization-bearing mutation so a
    // future route cannot accidentally bypass the policy.
    if (!await hasGlobalOrganizationAccess(req)) {
      throw new ValidationError('Only the install operator or a super administrator may assign organization access');
    }
    await User.setUserOrganizations(user.id, ids, user.role, null);
  } else if (req.body?.group_id !== undefined || req.body?.role !== undefined) {
    await User.refreshMembershipRoles(user.id, user.role);
  }
}

// An admin changing who the account is or what it may do ends its sessions:
// before this, PUT/PATCH and archive left every refresh session and access
// token working (SEC-10). Compared by value, because the edit form re-sends
// unchanged fields.
const SESSION_BOUND_FIELDS = ['password_hash', 'email', 'status', 'group_id', 'role'];
function sessionBoundChange(old, updated) {
  if (!old || !updated) return false;
  return SESSION_BOUND_FIELDS.some(f => String(old[f] ?? '') !== String(updated[f] ?? ''));
}

/**
 * Check the extra groups this request leaves the account with, against the
 * main group it leaves it with. Runs BEFORE the write, so a main group that
 * cannot have extras (a carrier, a collection point's login) or an extra that
 * cannot be one is refused with nothing changed. The cleaned list is kept on
 * the request for saveExtraGroups; undefined means "not sent, leave as is".
 */
async function checkExtraGroupsFor(req, mainGroupId, existingUserId = null) {
  const sent = req.body?.extra_group_ids;
  if (Array.isArray(sent)) {
    req._extraGroupIds = await User.checkExtraGroups(sent, mainGroupId);
    return;
  }
  req._extraGroupIds = undefined;
  // Only the main group changed: what the account already holds must still fit.
  if (existingUserId && req.body?.group_id !== undefined && req.body?.group_id !== null) {
    await User.checkExtraGroups(await User.getExtraGroupIds(existingUserId), mainGroupId);
  }
}

/** Store the checked list. Returns true when the account's extra groups changed. */
async function saveExtraGroups(user, req) {
  if (req._extraGroupIds === undefined) return false;
  const changed = await User.setExtraGroups(user.id, req._extraGroupIds, req.user?.id ?? null);
  user.extra_group_ids = req._extraGroupIds;
  if (changed) {
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'update',
      tableName: 'user_extra_groups',
      recordId: user.id,
      newValues: { extra_group_ids: req._extraGroupIds },
    });
  }
  return changed;
}

async function afterUserCreate(user, req) {
  await saveExtraGroups(user, req);
  await syncUserOrgAccess(user, req);
}

async function afterUserUpdate(user, req) {
  // What an account may do changed, so its sessions end (SEC-10).
  const extrasChanged = await saveExtraGroups(user, req);
  if (extrasChanged || sessionBoundChange(req._userBeforeUpdate, user)) await revokeUserSessions(user.id);
  await syncUserOrgAccess(user, req);
}

// Strip password hash + 2FA secrets from every user record in responses.
const ctrl = crudController(User, {
  serialize: sanitizeUser,
  // Org-access sync maintains authorization-bearing state — surface its
  // failures instead of returning 200 with stale privileged memberships.
  fatalAfterHooks: true,
  // Revoke the deleted user's WireGuard peers (kernel + nft + DB) so a removed
  // user can't keep a live tunnel. Advisory — caught + logged, never fails the
  // delete. req.user?.id stamps revoked_by.
  afterDelete: async (user, req) => {
    try {
      await revokeUserSessions(user.id);
    } finally {
      await userTunnelService.revokeAllForUser(user.id, req.user?.id ?? null);
    }
  },
  beforeUpdate: async (old, req) => {
    req._userBeforeUpdate = old;
    // Global identities are intentionally visible in every organization, but
    // visibility must not let an ordinary tenant administrator rewrite one.
    await assertCanManageGlobalIdentity(req, old);
    await assertCarrierNotResellerBound(old, req.body?.group_id);
    // Resolve the group_id ↔ legacy-role mirror on the incoming body (throws
    // 422 for a missing/deleted group or one without a kind).
    await User.resolveGroupMirror(req.body);
    await checkExtraGroupsFor(req, req.body.group_id ?? old.group_id, old.id);
    // Last-admin lockout guard: refuse demoting or deactivating the org's
    // final active admin-kind user.
    const demotes = old.role === 'admin' && req.body.role && req.body.role !== 'admin';
    const deactivates = old.role === 'admin' && old.status === 'active'
      && req.body.status && req.body.status !== 'active';
    if ((demotes || deactivates) && (await User.countOtherAdminKindUsers(req.orgId, old.id)) === 0) {
      throw new ValidationError('Cannot demote or deactivate the last administrator of the organization');
    }
  },
  beforeCreate: async (req) => {
    // The same mirror the model applies on insert, resolved early so the extra
    // groups are checked against the main group the account will really get.
    const probe = { group_id: req.body?.group_id, role: req.body?.role };
    await User.resolveGroupMirror(probe);
    await checkExtraGroupsFor(req, probe.group_id ?? null);
  },
  afterCreate: afterUserCreate,
  afterUpdate: afterUserUpdate,
});

router.use(authenticate);
router.use(orgScope);
// Staff identities, groups and memberships are control-plane rows: auth and
// RBAC read them from the primary database, so manage them there even when
// the organization uses an isolated subscriber database (DB-07).
router.use((req, res, next) => runInPrimaryContext(() => next()));

// Archive guards (delete has no before-hook): no self-archive — the actor
// would lock themselves out instantly with nobody guaranteed able to restore
// them — and no archiving the org's last active admin.
async function guardArchive(req, res, next) {
  try {
    if (Number(req.params.id) === Number(req.user?.id)) {
      throw new ValidationError('You cannot archive your own account');
    }
    const target = await User.findById(req.params.id, req.orgId);
    await assertCanManageGlobalIdentity(req, target);
    if (target && target.role === 'admin' && target.status === 'active'
        && (await User.countOtherAdminKindUsers(req.orgId, target.id)) === 0) {
      throw new ValidationError('Cannot archive the last administrator of the organization');
    }
    next();
  } catch (err) {
    next(err);
  }
}

router.get('/', requirePermission('users.view'), ctrl.list);
router.get('/:id', requirePermission('users.view'), ctrl.get);
router.post('/', requirePermission('users.create'), restrictRoleAssignment, validate(createUser, { strip: true }), hashPasswordField, ctrl.create);
router.put('/:id', requirePermission('users.update'), restrictRoleAssignment, validate(updateUser, { strip: true }), hashPasswordField, ctrl.update);
router.patch('/:id', requirePermission('users.update'), restrictRoleAssignment, validate(patchUser, { strip: true }), hashPasswordField, ctrl.partialUpdate);
router.delete('/:id', requirePermission('users.delete'), guardArchive, ctrl.destroy);
router.post('/:id/restore', requirePermission('users.update'), async (req, _res, next) => {
  try {
    const target = await User.findByIdIncludingDeleted(req.params.id, req.orgId);
    await assertCanManageGlobalIdentity(req, target);
    next();
  } catch (err) { next(err); }
}, ctrl.restore);

// Reassign an ARCHIVED user's group without restoring them — the path the
// group-delete guard points admins at ("restore-and-reassign" is no longer
// required). Deliberately restricted to archived rows: live users must go
// through the normal edit (which carries the last-admin/status guards), and
// archived users are inactive by definition, so a group change here can never
// affect the last-admin invariant. The normal update path can't reach
// archived rows (BaseModel.update filters deleted_at IS NULL), hence the raw
// UPDATE below.
router.patch('/:id/group',
  requirePermission('users.update'),
  restrictRoleAssignment,
  validate(setArchivedGroup, { strip: true }),
  async (req, res, next) => {
    try {
      const target = await User.findByIdIncludingDeleted(req.params.id, req.orgId);
      if (!target) {
        return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found' } });
      }
      if (!target.deleted_at) {
        throw new ValidationError('This endpoint reassigns ARCHIVED users only — edit active users through the user form');
      }

      const data = { group_id: req.body.group_id };
      await User.resolveGroupMirror(data); // validates the group, derives the role mirror
      await assertCarrierNotResellerBound(target, data.group_id);
      // The extra groups the archived account still holds must fit its new main group.
      await User.checkExtraGroups(await User.getExtraGroupIds(target.id), data.group_id);

      const db = require('../config/database');
      // Re-assert deleted_at IS NOT NULL in the WRITE (not just the earlier
      // read): a concurrent restore between the check above and here must not
      // let this archived-only endpoint mutate a now-active account. Zero
      // affected rows means the row stopped being archived — treat as 404.
      const [result] = await db.query(
        'UPDATE users SET group_id = ?, role = ? WHERE id = ? AND deleted_at IS NOT NULL',
        [data.group_id, data.role, target.id],
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Archived user not found' } });
      }
      await User.refreshMembershipRoles(target.id, data.role);

      await auditLog.log({
        userId: req.user?.id,
        organizationId: req.orgId,
        action: 'update',
        tableName: 'users',
        recordId: target.id,
        oldValues: { group_id: target.group_id, role: target.role },
        newValues: data,
      });

      const updated = await User.findByIdIncludingDeleted(target.id, req.orgId);
      res.json({ data: sanitizeUser(updated) });
    } catch (err) {
      next(err);
    }
  });

// Get user's permissions
router.get('/:id/permissions', requirePermission('users.view'), async (req, res, next) => {
  try {
    const permissions = await User.getPermissions(req.params.id, req.orgId);
    res.json({ data: permissions });
  } catch (err) {
    next(err);
  }
});

// Get the organizations a user can access (memberships) — powers the org
// multi-select prefill in the user form.
router.get('/:id/organizations', requirePermission('users.view'), async (req, res, next) => {
  try {
    if (!await hasGlobalOrganizationAccess(req)) {
      throw new ForbiddenError(
        'Only the install operator or a super administrator may view organization access assignments',
      );
    }
    const organizations = await User.getOrganizations(req.params.id);
    res.json({ data: organizations.map((o) => ({ id: o.id, name: o.name, membership_role: o.membership_role })) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
