import { CloudOff } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { ErrorPageTemplate } from './ErrorPageTemplate';

/** 503: the server cannot be reached. */
export function ServiceUnavailablePage() {
  return (
    <ErrorPageTemplate
      code="No answer"
      title="LedgerFlow is not answering"
      description="The server may just be starting up, which takes up to a minute. Try again shortly."
      icon={CloudOff}
      actions={<Button onClick={() => window.location.reload()}>Try again</Button>}
    />
  );
}
