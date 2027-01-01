import { Lock } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { ErrorPageTemplate } from './ErrorPageTemplate';

/** 401: a login is needed. */
export function UnauthorizedPage() {
  const navigate = useNavigate();
  return (
    <ErrorPageTemplate
      code="Not logged in"
      title="Log in to open this page"
      description="You were logged out, or your login has run out."
      icon={Lock}
      actions={
        <Button onClick={() => navigate('/login')}>Log in</Button>
      }
    />
  );
}
