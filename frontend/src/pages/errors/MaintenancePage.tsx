import { Wrench } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { ErrorPageTemplate } from './ErrorPageTemplate';

/** Shown while the app is being worked on. */
export function MaintenancePage() {
  return (
    <ErrorPageTemplate
      code="Closed for a short while"
      title="We are working on LedgerFlow"
      description="It will be back soon. Nothing you have saved is lost."
      icon={Wrench}
      actions={<Button onClick={() => window.location.reload()}>Try again</Button>}
    />
  );
}
