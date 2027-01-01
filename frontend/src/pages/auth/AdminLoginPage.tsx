import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { AuthLayout } from '../../layouts/AuthLayout';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';

/**
 * The Super Admin's own login. The server lets nobody else in here.
 * The ID and password come from SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD on the server.
 */
export function AdminLoginPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { isSuperAdmin, refreshSession } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (isSuperAdmin) return <Navigate to="/admin" replace />;

  const logIn = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await apiClient.post('/auth/login', { email: email.trim(), password, adminOnly: true });
      // Nothing of a business that was open in this browser before may stay behind
      qc.clear();
      await refreshSession();
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(apiErrorMessage(err) ?? 'We could not log you in. Please try again.');
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Super Admin" subtitle="Only for the team that runs LedgerFlow">
      <form onSubmit={logIn} className="space-y-4">
        {error && (
          <p
            role="alert"
            className="p-3 rounded-md bg-status-errorBg border border-status-errorBorder text-sm text-status-errorText"
          >
            {error}
          </p>
        )}
        <Input
          label="Admin ID"
          type="email"
          required
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          label="Password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" className="w-full" isLoading={busy}>
          <ShieldCheck className="h-4 w-4" />
          Log in to the admin panel
        </Button>
      </form>
    </AuthLayout>
  );
}
