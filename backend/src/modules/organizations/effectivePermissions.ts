/** Works out what a person may do in a business: the rights of their role, or the ones picked for them alone. */

import { and, eq, inArray } from 'drizzle-orm';
import {
  membershipRoles,
  organizationMemberships,
  permissions,
  rolePermissions,
  roles,
  staffPermissions,
} from '../../database/schema.js';
import type { AppDb } from '../../providers/interfaces.js';
import { ALL_PERMISSIONS, PERMISSION_FEATURES, type PermissionCode } from './constants.js';

const KNOWN_CODES = new Set<string>(ALL_PERMISSIONS);

export function isPermissionCode(code: string): code is PermissionCode {
  return KNOWN_CODES.has(code);
}

interface MembershipRef {
  membershipId: string;
  userId: string;
  isOwner: boolean;
}

export interface EffectiveAccess {
  roles: string[];
  permissions: Set<PermissionCode>;
  isCustom: boolean;
}

/**
 * Owner: everything. Staff with saved staff_permissions rows: exactly those.
 * Otherwise: the preset of their role(s). Every lookup is scoped to one business.
 */
export async function loadEffectiveAccess(
  db: AppDb,
  organizationId: string,
  members: MembershipRef[],
): Promise<Map<string, EffectiveAccess>> {
  const result = new Map<string, EffectiveAccess>();
  if (members.length === 0) return result;

  const roleRows = await db
    .select({
      membershipId: membershipRoles.membershipId,
      roleCode: roles.code,
      permissionCode: permissions.code,
    })
    .from(membershipRoles)
    .innerJoin(
      roles,
      and(eq(roles.id, membershipRoles.roleId), eq(roles.organizationId, organizationId)),
    )
    .leftJoin(
      rolePermissions,
      and(
        eq(rolePermissions.roleId, roles.id),
        eq(rolePermissions.organizationId, organizationId),
      ),
    )
    .leftJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(
      and(
        eq(membershipRoles.organizationId, organizationId),
        inArray(
          membershipRoles.membershipId,
          members.map((m) => m.membershipId),
        ),
      ),
    );

  const customRows = await db
    .select()
    .from(staffPermissions)
    .where(
      and(
        eq(staffPermissions.organizationId, organizationId),
        inArray(
          staffPermissions.userId,
          members.map((m) => m.userId),
        ),
      ),
    );

  for (const member of members) {
    const ownRoleRows = roleRows.filter((r) => r.membershipId === member.membershipId);
    const ownCustomRows = customRows.filter((r) => r.userId === member.userId);
    const roleSet = new Set(ownRoleRows.map((r) => r.roleCode));
    const codes: string[] = [];

    if (member.isOwner) {
      roleSet.add('business_owner');
      codes.push(...ALL_PERMISSIONS);
    } else if (ownCustomRows.length > 0) {
      for (const row of ownCustomRows) {
        if (row.canView) codes.push(`${row.feature}:view`);
        if (row.canCreate) codes.push(`${row.feature}:create`);
        if (row.canEdit) codes.push(`${row.feature}:edit`);
        if (row.canDelete) codes.push(`${row.feature}:delete`);
      }
    } else {
      codes.push(...ownRoleRows.flatMap((r) => r.permissionCode ?? []));
    }

    result.set(member.membershipId, {
      roles: Array.from(roleSet),
      permissions: new Set(codes.filter(isPermissionCode)),
      isCustom: !member.isOwner && ownCustomRows.length > 0,
    });
  }
  return result;
}

/** For rules that depend on who is saving something, deep inside a service. */
export async function loadMemberAccess(
  db: AppDb,
  organizationId: string,
  userId: string,
): Promise<(EffectiveAccess & { isOwner: boolean }) | null> {
  const [member] = await db
    .select({
      membershipId: organizationMemberships.id,
      userId: organizationMemberships.userId,
      isOwner: organizationMemberships.isOwner,
    })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.isActive, true),
      ),
    )
    .limit(1);
  if (!member) return null;
  const access = await loadEffectiveAccess(db, organizationId, [member]);
  return { ...access.get(member.membershipId)!, isOwner: member.isOwner };
}

export async function userHasPermission(
  db: AppDb,
  organizationId: string,
  userId: string,
  code: PermissionCode,
): Promise<boolean> {
  return Boolean((await loadMemberAccess(db, organizationId, userId))?.permissions.has(code));
}

/**
 * Replaces the exact permissions of one person in one business. Writes every feature row, unless the
 * choice is exactly their role's: then nothing is stored and they keep following the role.
 */
export async function saveStaffPermissions(
  tx: AppDb,
  organizationId: string,
  member: { membershipId: string; userId: string },
  codes: PermissionCode[],
): Promise<void> {
  const { userId } = member;
  const granted = new Set<string>(codes);
  await tx
    .delete(staffPermissions)
    .where(
      and(eq(staffPermissions.organizationId, organizationId), eq(staffPermissions.userId, userId)),
    );
  const access = await loadEffectiveAccess(tx, organizationId, [{ ...member, isOwner: false }]);
  const fromRole = access.get(member.membershipId)!.permissions;
  if (fromRole.size === granted.size && [...fromRole].every((code) => granted.has(code))) return;

  await tx.insert(staffPermissions).values(
    PERMISSION_FEATURES.map(({ key }) => ({
      organizationId,
      userId,
      feature: key,
      canView: granted.has(`${key}:view`),
      canCreate: granted.has(`${key}:create`),
      canEdit: granted.has(`${key}:edit`),
      canDelete: granted.has(`${key}:delete`),
    })),
  );
}
