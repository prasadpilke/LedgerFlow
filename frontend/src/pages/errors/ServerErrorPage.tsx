import { ServerCrash } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { ErrorPageTemplate } from './ErrorPageTemplate';

/** 500: something went wrong on our side. */
export function ServerErrorPage() {
  const navigate = useNavigate();
  return (
    <ErrorPageTemplate
      code="Error on our side"
      title="That did not work"
      description="Something went wrong on our server. Wait a moment, then try again."
      icon={ServerCrash}
      actions={
        <>
          <Button variant="secondary" onClick={() => navigate('/dashboard')}>
            Go to the start page
          </Button>
          <Button onClick={() => window.location.reload()}>Try again</Button>
        </>
      }
    />
  );
}
