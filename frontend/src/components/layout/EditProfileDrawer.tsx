import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Camera, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { queryKeys } from '../../lib/queryKeys';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, ApiClientError, apiErrorMessage } from '../../services/apiClient';
import type { EditableProfile } from '../../types/api';
import { toAvatarDataUrl } from '../../utils/avatarImage';
import { formatMobile } from '../../utils/format';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { DrawerFooter, SlideOverDrawer } from '../ui/SlideOverDrawer';

type ProfileForm = {
  fullName: string;
  email: string;
  designation: string;
  avatarInitials: string;
  avatarUrl: string | null;
};

const toForm = (p: EditableProfile): ProfileForm => ({
  fullName: p.fullName,
  email: p.email ?? '',
  designation: p.designation ?? '',
  avatarInitials: p.avatarInitials ?? '',
  avatarUrl: p.avatarUrl,
});

function ProfileFormFields({ profile, onClose }: { profile: EditableProfile; onClose: () => void }) {
  const { activeOrg, refreshSession } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(() => toForm(profile));
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const set = (patch: Partial<ProfileForm>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: () => {
      // A login email is locked on the server, so it is not sent at all
      const { email, ...rest } = form;
      return apiClient.patch<EditableProfile>('/auth/profile', profile.emailEditable ? { ...rest, email } : rest);
    },
    onSuccess: async (saved) => {
      qc.setQueryData(queryKeys.profile.current(activeOrg?.organizationId), saved);
      void qc.invalidateQueries({ queryKey: ['staff'] });
      await refreshSession({ silent: true });
      showToast('success', 'Profile updated');
      onClose();
    },
    onError: (err) => {
      setErrors((err instanceof ApiClientError && err.details) || {});
      showToast('error', 'Could not save your profile', apiErrorMessage(err));
    },
  });

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      set({ avatarUrl: await toAvatarDataUrl(file) });
    } catch {
      showToast('error', 'This photo could not be read', 'Choose a JPEG or PNG image.');
    }
  };

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setErrors({});
        save.mutate();
      }}
    >
      <div className="flex items-center gap-4">
        <Avatar name={form.fullName} initials={form.avatarInitials.toUpperCase()} photo={form.avatarUrl} size="lg" />
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
              <Camera className="h-4 w-4" strokeWidth={1.75} />
              {form.avatarUrl ? 'Change photo' : 'Upload photo'}
            </Button>
            {form.avatarUrl && (
              <Button type="button" variant="secondary" size="sm" onClick={() => set({ avatarUrl: null })}>
                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                Remove
              </Button>
            )}
          </div>
          <p className="text-xs text-ink-secondary">JPEG or PNG. Your initials show when there is no photo.</p>
          {errors.avatarUrl && <p className="text-xs text-status-errorText">{errors.avatarUrl[0]}</p>}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png"
          aria-label="Profile photo"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            void pickPhoto(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      <Input
        label="Full Name"
        name="fullName"
        required
        autoComplete="name"
        value={form.fullName}
        error={errors.fullName?.[0]}
        onChange={(e) => set({ fullName: e.target.value })}
      />

      <div>
        <p className="text-[13px] font-medium text-ink mb-1.5">Mobile Number</p>
        {profile.mobileNumber ? (
          <div className="h-10 px-3.5 rounded-md border border-line bg-surface-subtle flex items-center justify-between text-sm text-ink">
            <span className="tabular-nums">{formatMobile(profile.mobileNumber)}</span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-status-successText">
              <BadgeCheck className="h-4 w-4" strokeWidth={1.75} />
              Verified
            </span>
          </div>
        ) : (
          <Link to="/link-mobile" onClick={onClose} className="text-sm font-medium text-brand hover:underline">
            Add your mobile number to sign in with an OTP
          </Link>
        )}
      </div>

      <Input
        label="Email (Optional)"
        name="email"
        type="email"
        autoComplete="email"
        placeholder="you@business.com"
        value={form.email}
        disabled={!profile.emailEditable}
        description={profile.emailEditable ? undefined : 'You sign in with this email, so it cannot be changed here.'}
        error={errors.email?.[0]}
        onChange={(e) => set({ email: e.target.value })}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="sm:col-span-2">
          <Input
            label="Designation / Role Title"
            name="designation"
            placeholder="e.g. Managing Partner"
            maxLength={120}
            value={form.designation}
            description={`Shown in ${activeOrg?.organizationName ?? 'this business'} only`}
            error={errors.designation?.[0]}
            onChange={(e) => set({ designation: e.target.value })}
          />
        </div>
        <Input
          label="Initials"
          name="avatarInitials"
          placeholder="Auto"
          maxLength={3}
          className="uppercase placeholder:normal-case"
          value={form.avatarInitials}
          error={errors.avatarInitials?.[0]}
          onChange={(e) => set({ avatarInitials: e.target.value })}
        />
      </div>

      <DrawerFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" isLoading={save.isPending} disabled={form.fullName.trim().length < 2}>
          Save Profile
        </Button>
      </DrawerFooter>
    </form>
  );
}

export function EditProfileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const query = useQuery({
    queryKey: queryKeys.profile.current(activeOrg?.organizationId),
    queryFn: () => apiClient.get<EditableProfile>('/auth/profile'),
    enabled: open,
  });

  useEffect(() => {
    if (!open || !query.isError) return;
    showToast('error', 'Could not load your profile', apiErrorMessage(query.error));
    onClose();
  }, [open, query.isError, query.error, showToast, onClose]);

  return (
    <SlideOverDrawer open={open} onClose={onClose} title="Edit Profile">
      {query.data ? (
        <ProfileFormFields profile={query.data} onClose={onClose} />
      ) : (
        <p className="text-sm text-ink-secondary">Loading your profile...</p>
      )}
    </SlideOverDrawer>
  );
}
