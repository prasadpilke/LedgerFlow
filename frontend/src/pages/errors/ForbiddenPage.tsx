import { ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { ErrorPageTemplate } from './ErrorPageTemplate';

/** 403: this person may not open the page. */
export function ForbiddenPage() {
  const navigate = useNavigate();
  return (
    <ErrorPageTemplate
      code="No access"
      title="This page is not open to you"
      description="Your login does not include this page. The owner of the business can switch it on for you under Setup, Staff."
      icon={ShieldAlert}
      actions={
        <>
          <Button variant="secondary" onClick={() => navigate(-1)}>
            Go back
          </Button>
          <Button onClick={() => navigate('/dashboard')}>Go to the start page</Button>
        </>
      }
    />
  );
}
