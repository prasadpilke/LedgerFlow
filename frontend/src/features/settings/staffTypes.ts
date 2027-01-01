/** The shape of staff and roles as the server sends them. */

import type { PermissionFeature } from './AccessEditor';

export interface StaffRow {
  membershipId: string;
  userId: string;
  fullName: string;
  mobileNumber: string | null;
  email: string | null;
  isOwner: boolean;
  isActive: boolean;
  employeeCode: string | null;
  department: string | null;
  designation: string | null;
  assignedWarehouseId: string | null;
  assignedWarehouseName: string | null;
  businessName: string;
  joinedAt: string;
  roles: Array<{ id: string; code: string; name: string }>;
  permissions: string[];
  hasCustomPermissions: boolean;
}

export interface RoleRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  permissions: string[];
}

export interface RolesResponse {
  features: PermissionFeature[];
  roles: RoleRow[];
}
