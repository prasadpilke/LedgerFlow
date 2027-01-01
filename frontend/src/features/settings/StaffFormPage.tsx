import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { LoadError } from '../../components/ui/LoadError';
import { MoreFields } from '../../components/ui/MoreFields';
import { Select } from '../../components/ui/Select';
import { SlipFooter, SlipSheet } from '../../components/ui/Slip';
import { ToggleRow } from '../../components/ui/ToggleSwitch';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Warehouse } from '../../types/api';
import { formatMobile } from '../../utils/format';
import { AccessEditor, menuFacts } from './AccessEditor';
import { JobCards } from './JobCards';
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

/** Adds a staff member or changes what they may do. */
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
        : apiClient.post<{ fullName: string }>('/organizations/staff', body);
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ['staff'] });
      const name = (saved as { fullName?: string }).fullName ?? form.fullName.trim();
      showToast(
        'success',
        isEdit ? 'Staff details saved' : `${name} was added`,
        isEdit
          ? undefined
          : name === form.fullName.trim()
            ? `They can now log in with +91 ${form.mobileNumber} and an OTP.`
            : `+91 ${form.mobileNumber} already belongs to ${name}, so they are listed under that name.`,
      );
      navigate('/team/staff');
    },
    onError: (err) => {
      showToast('error', 'The staff details were not saved', apiErrorMessage(err));
    },
  });

  const handleSave = (formElement: HTMLFormElement) => {
    const next: Record<string, string> = {};
    if (form.fullName.trim().length < 2) next.fullName = 'Enter their name';
    if (!/^[6-9]\d{9}$/.test(form.mobileNumber) && !(isEdit && !member?.mobileNumber && !form.mobileNumber)) {
      next.mobileNumber = 'Enter a valid 10-digit mobile number';
    }
    if (!form.roleId) next.job = 'Choose their job';
    setErrors(next);
    const first = Object.keys(next)[0];
    if (first) formElement.querySelector<HTMLElement>(`[name="${first}"], #${first}`)?.focus();
    else saveMutation.mutate();
  };

  const notFound = isEdit && staffQ.isSuccess && (!member || member.isOwner);

  const toStaffList = () => navigate('/team/staff');

  return (
    <SlipSheet
      title={isEdit ? 'Edit staff' : 'Add staff'}
      hint="They log in with their own mobile number and an OTP, so there is no password to share."
      width="full"
      onBack={toStaffList}
      facts={
        ready
          ? [
              { label: 'Name', value: form.fullName },
              { label: 'Mobile no.', value: form.mobileNumber && formatMobile(`+91${form.mobileNumber}`) },
              { label: 'Job', value: roles.find((r) => r.id === form.roleId)?.name },
              ...menuFacts(permissions),
            ]
          : undefined
      }
    >
      {rolesQ.isError || staffQ.isError ? (
        <LoadError
          onRetry={() => {
            void rolesQ.refetch();
            if (isEdit) void staffQ.refetch();
          }}
        />
      ) : notFound ? (
        <Card className="p-8 text-center text-sm text-ink-secondary">This person is not on your staff list.</Card>
      ) : !ready ? (
        <p className="py-8 text-center text-sm text-ink-secondary">Loading…</p>
      ) : (
        <form
          noValidate
          className="space-y-8"
          onSubmit={(e) => {
            e.preventDefault();
            handleSave(e.currentTarget);
          }}
        >
          <section aria-labelledby="staff-who" className="space-y-4">
            <h2 id="staff-who" className="text-lg font-bold">
              Who are they?
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Name"
                name="fullName"
                required
                value={form.fullName}
                onChange={(e) => set({ fullName: e.target.value })}
                error={errors.fullName}
              />
              <Input
                label="Mobile no."
                name="mobileNumber"
                required
                type="tel"
                inputMode="numeric"
                maxLength={10}
                placeholder="10 digits, without +91"
                value={form.mobileNumber}
                onChange={(e) => set({ mobileNumber: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                error={errors.mobileNumber}
              />
            </div>
            {isEdit && (
              <ToggleRow
                label="Can log in"
                about="Switch this off to keep them out for a while. Nothing of theirs is deleted."
                checked={form.isActive}
                onChange={(isActive) => set({ isActive })}
              />
            )}
            <MoreFields startOpen={Boolean(form.designation || form.department || form.assignedWarehouseId)}>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Designation (optional)"
                  name="designation"
                  placeholder="Counter salesperson"
                  value={form.designation}
                  onChange={(e) => set({ designation: e.target.value })}
                />
                <Input
                  label="Department (optional)"
                  name="department"
                  value={form.department}
                  onChange={(e) => set({ department: e.target.value })}
                />
                {(warehousesQ.data?.length ?? 0) > 0 && (
                  <Select
                    label="Their warehouse (optional)"
                    description="Their new bills start with it"
                    value={form.assignedWarehouseId}
                    onChange={(e) => set({ assignedWarehouseId: e.target.value })}
                  >
                    <option value="">None in particular</option>
                    {warehousesQ.data
                      ?.filter((w) => !w.isShared)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                  </Select>
                )}
              </div>
            </MoreFields>
          </section>

          <section id="job" tabIndex={-1} aria-labelledby="staff-job" className="space-y-3 outline-none">
            <h2 id="staff-job" className="text-lg font-bold">
              What is their job?
            </h2>
            {errors.job && <p className="text-sm text-status-errorText">{errors.job}</p>}
            <JobCards roles={roles} value={form.roleId} onChange={applyRole} />
          </section>

          <section aria-labelledby="staff-access">
            <h2 id="staff-access" className="text-lg font-bold">
              What may they do?
            </h2>
            <p className="mt-0.5 mb-4 text-sm text-ink-secondary">
              {form.roleId ? 'The job has filled this in.' : 'The job fills this in.'} Press a word to allow it or to take it away. It counts for{' '}
              {activeOrg?.organizationName} only.
            </p>
            <AccessEditor
              features={rolesQ.data?.features ?? []}
              value={permissions}
              onChange={setPermissions}
              canGrant={canGrant}
            />
          </section>

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={toStaffList}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saveMutation.isPending}>
              {isEdit ? 'Save staff details' : 'Add staff'}
            </Button>
          </SlipFooter>
        </form>
      )}
    </SlipSheet>
  );
}
