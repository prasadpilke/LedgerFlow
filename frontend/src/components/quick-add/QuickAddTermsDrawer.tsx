import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { DrawerFooter, SlideOverDrawer } from '../ui/SlideOverDrawer';
import { Textarea } from '../ui/Textarea';

export interface TermsTemplate {
  id: string;
  title: string;
  body: string;
}

export function QuickAddTermsDrawer({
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
    onError: (e) => showToast('error', 'Could not save', apiErrorMessage(e)),
  });

  return (
    <SlideOverDrawer open={open} onClose={onClose} title="Add Terms & Conditions">
      <div className="space-y-4">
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
          placeholder="1. Goods once sold will not be taken back."
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <DrawerFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={title.trim().length < 2 || body.trim().length < 2}
            isLoading={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            Save Terms
          </Button>
        </DrawerFooter>
      </div>
    </SlideOverDrawer>
  );
}
