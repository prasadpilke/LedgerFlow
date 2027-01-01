import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card } from '../../components/ui/Card';

/** The common look of all error pages. */
export function ErrorPageTemplate({
  code,
  title,
  description,
  icon: Icon,
  actions,
}: {
  code: string;
  title: string;
  description: string;
  icon: LucideIcon;
  actions: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-surface-bg flex items-center justify-center p-4">
      <Card className="max-w-lg w-full p-6 sm:p-8">
        <p className="flex items-center gap-2 text-sm font-medium text-ink-secondary">
          <Icon className="h-5 w-5 text-brand" strokeWidth={1.75} />
          {code}
        </p>
        <h1 className="text-2xl font-bold text-ink mt-3">{title}</h1>
        <p className="text-base text-ink-secondary mt-2">{description}</p>
        <div className="mt-6 flex items-center gap-2.5 flex-wrap">{actions}</div>
      </Card>
    </div>
  );
}
