import { FileQuestion } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { ErrorPageTemplate } from './ErrorPageTemplate';

/** 404: there is no such page. */
export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <ErrorPageTemplate
      code="Page not found"
      title="There is nothing at this address"
      description="The link may be old, or a letter in it may be wrong."
      icon={FileQuestion}
      actions={
        <Button onClick={() => navigate('/dashboard')}>Go to the start page</Button>
      }
    />
  );
}
