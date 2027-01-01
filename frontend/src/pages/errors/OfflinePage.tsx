import { WifiOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { ErrorPageTemplate } from './ErrorPageTemplate';

/** What to do without a connection. */
export function OfflinePage() {
  const navigate = useNavigate();

  const handleRetry = () => {
    if (navigator.onLine) {
      navigate('/dashboard');
    } else {
      window.location.reload();
    }
  };

  return (
    <ErrorPageTemplate
      code="Offline"
      title="You have no internet"
      description="Connect to Wi-Fi or mobile data, then try again."
      icon={WifiOff}
      actions={<Button onClick={handleRetry}>Try again</Button>}
    />
  );
}
