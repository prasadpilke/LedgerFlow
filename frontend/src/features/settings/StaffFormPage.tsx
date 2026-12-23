import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Warehouse } from '../../types/api';
import { PermissionMatrix } from './PermissionMatrix';
import type { RolesResponse, StaffRow } from './staffTypes';

const EMPTY_FORM = {
  fullName: '',
  mobileNumber: '',
  designation: '',
  department: '',
  roleId: '',
  assignedWarehouseId: '',
  isActive: true,
};

export function StaffFormPage() {
  const { membershipId } = useParams<{ membershipId: string }>();
  const isEdit = Boolean(membershipId);
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const orgId = activeOrg?.organizationId;

  const [form, setForm] = useState(EMPTY_FORM);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);

  const rolesQ = useQuery({
    queryKey: ['roles', orgId],
    queryFn: () => apiClient.get<RolesResponse>('/organizations/roles'),
  });
  const staffQ = useQuery({
    queryKey: ['staff', orgId],
    queryFn: () => apiClient.get<StaffRow[]>('/organizations/staff'),
    enabled: isEdit,
  });
  const warehousesQ = useQuery({
    queryKey: ['warehouses-staff', orgId],
    queryFn: () => apiClient.get<Warehouse[]>('/warehouses'),
    enabled: hasPermission('warehouses:view'),
  });

  const roles = (rolesQ.data?.roles ?? []).filter((r) => r.code !== 'business_owner');
  const member = staffQ.data?.find((m) => m.membershipId === membershipId);
  const canGrant = (code: string) => hasPermission(code);

  // Fill the form once, when the data it depends on has arrived
  useEffect(() => {
    if (ready || !rolesQ.data) return;
    if (isEdit) {
      if (!member) return;
      setForm({
        fullName: member.fullName,
        mobileNumber: member.mobileNumber?.replace(/^\+91/, '') ?? '',
        designation: member.designation ?? '',
        department: member.department ?? '',
        roleId: member.roles[0]?.id ?? '',
        assignedWarehouseId: member.assignedWarehouseId ?? '',
        isActive: member.isActive,
      });
      setPermissions(member.permissions);
    } else if (roles[0]) {
      setForm((p) => ({ ...p, roleId: roles[0].id }));
      setPermissions(roles[0].permissions.filter(canGrant));
    }
    setReady(true);
  });

  const set = (patch: Partial<typeof EMPTY_FORM>) => {
    setForm((p) => ({ ...p, ...patch }));
    setErrors({});
  };

  const applyRole = (roleId: string) => {
    set({ roleId });
    setPermissions((roles.find((r) => r.id === roleId)?.permissions ?? []).filter(canGrant));
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const body = {
        fullName: form.fullName.trim(),
        // An older email-only member keeps signing in by email until a number is entered
        ...(form.mobileNumber ? { mobileNumber: form.mobileNumber } : {}),
        roleId: form.roleId,
        designation: form.designation.trim() || null,
        department: form.department.trim() || null,
        assignedWarehouseId: form.assignedWarehouseId || null,
        permissions,
      };
      return isEdit
        ? apiClient.put(`/organizations/staff/${membershipId}`, { ...body, isActive: form.isActive })
        : apiClient.post('/organizations/staff', body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff'] });
      showToast(
        'success',
        isEdit ? 'Staff details saved' : 'Staff member added',
        isEdit ? undefined : `They can now log in with +91 ${form.mobileNumber} and an OTP.`,
      );
      navigate('/team/staff');
    },
    onError: (err) => {
      showToast('error', 'Could not save', apiErrorMessage(err));
    },
  });

  const handleSave = () => {
    const next: Record<string, string> = {};
    if (form.fullName.trim().length < 2) next.fullName = 'Enter the staff name';
    if (!/^[6-9]\d{9}$/.test(form.mobileNumber) && !(isEdit && !member?.mobileNumber && !form.mobileNumber)) {
      next.mobileNumber = 'Enter a valid 10-digit mobile number';
    }
    setErrors(next);
    if (Object.keys(next).length === 0) saveMutation.mutate();
  };

  const loading = rolesQ.isLoading || (isEdit && staffQ.isLoading);
  const notFound = isEdit && staffQ.isSuccess && (!member || member.isOwner);

  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader
        title={isEdit ? 'Edit Staff' : 'Add Staff'}
        subtitle="Staff log in with this mobile number and an OTP"
      />

      {rolesQ.isError || staffQ.isError ? (
        <Card className="p-8 text-center text-sm text-status-errorText">Unable to load this page. Please refresh.</Card>
      ) : loading ? (
        <Card className="p-8 text-center text-sm text-ink-secondary">Loading staff details...</Card>
      ) : notFound ? (
        <Card className="p-8 text-center text-sm text-ink-secondary">This staff member could not be found.</Card>
      ) : (
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink mb-4">Staff Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Name"
                name="fullName"
                required
                value={form.fullName}
                onChange={(e) => set({ fullName: e.target.value })}
                error={errors.fullName}
              />
              <Input
                label="Mobile Number"
                name="mobileNumber"
                required
                type="tel"
                inputMode="numeric"
                maxLength={10}
                placeholder="10-digit number used to log in"
                value={form.mobileNumber}
                onChange={(e) => set({ mobileNumber: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                error={errors.mobileNumber}
              />
              <Select label="Role" required value={form.roleId} onChange={(e) => applyRole(e.target.value)}>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Select>
              <Input
                label="Designation"
                name="designation"
                placeholder="e.g. Counter salesperson"
                value={form.designation}
                onChange={(e) => set({ designation: e.target.value })}
              />
              <Input
                label="Department"
                name="department"
                value={form.department}
                onChange={(e) => set({ department: e.target.value })}
              />
              {(warehousesQ.data?.length ?? 0) > 0 && (
                <Select
                  label="Assigned Warehouse"
                  value={form.assignedWarehouseId}
                  onChange={(e) => set({ assignedWarehouseId: e.target.value })}
                >
                  <option value="">Not assigned</option>
                  {warehousesQ.data
                    ?.filter((w) => !w.isShared)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                </Select>
              )}
              {isEdit && (
                <Select
                  label="Status"
                  value={form.isActive ? 'active' : 'inactive'}
                  onChange={(e) => set({ isActive: e.target.value === 'active' })}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive (cannot log in)</option>
                </Select>
              )}
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink">Set Permissions</h2>
            <p className="text-sm text-ink-secondary mb-4">
              Applies to {activeOrg?.organizationName} only. Choosing a role fills these in; adjust them as needed.
            </p>
            <PermissionMatrix
              features={rolesQ.data?.features ?? []}
              value={permissions}
              onChange={setPermissions}
              canGrant={canGrant}
            />
          </Card>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => navigate('/team/staff')}>
              Cancel
            </Button>
            <Button onClick={handleSave} isLoading={saveMutation.isPending}>
              {isEdit ? 'Save' : 'Add Staff'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
