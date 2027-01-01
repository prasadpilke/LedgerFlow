import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Slip, SlipFooter } from '../ui/Slip';
import { Textarea } from '../ui/Textarea';

export interface TermsTemplate {
  id: string;
  title: string;
  body: string;
}

/** Adds terms that are printed at the foot of a bill. */
export function QuickAddTermsModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (template: TermsTemplate) => void;
}) {
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setBody('');
  }, [open]);

  const mutation = useMutation({
    mutationFn: () => apiClient.post<TermsTemplate>('/terms-templates', { title, body }),
    onSuccess: (template) => {
      void qc.invalidateQueries({ queryKey: ['terms-templates'] });
      showToast('success', 'Terms saved');
      onCreated(template);
      onClose();
    },
    onError: (e) => showToast('error', 'The terms were not saved', apiErrorMessage(e)),
  });

  return (
    <Slip open={open} onClose={onClose} title="New terms" hint="Printed at the foot of the bills you choose it for.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          mutation.mutate();
        }}
      >
        <Input
          label="Title"
          required
          placeholder="Standard sale terms"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Textarea
          label="Terms"
          required
          rows={8}
          placeholder="1. Goods can be returned within 7 days with this bill."
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <SlipFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={title.trim().length < 2 || body.trim().length < 2}
            isLoading={mutation.isPending}
          >
            Save terms
          </Button>
        </SlipFooter>
      </form>
    </Slip>
  );
}
