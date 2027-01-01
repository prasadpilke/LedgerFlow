import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { PAGE_WIDTH, PageIntro } from '../../components/public/ui';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { apiClient, ApiClientError } from '../../services/apiClient';
import { usePageSeo } from '../../utils/seo';

const partnerSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name').max(200),
  companyName: z.string().trim().min(2, 'Enter your business or firm name').max(200),
  email: z.string().trim().email('Enter a valid business email'),
  phone: z.string().trim().max(30).optional(),
  city: z.string().trim().max(120).optional(),
  partnerType: z.enum(['reseller', 'accountant_partner', 'implementation', 'technology']),
  message: z
    .string()
    .trim()
    .min(10, 'Please share at least 10 characters about your business or partnership interest')
    .max(2000),
});

type PartnerFormValues = z.infer<typeof partnerSchema>;

const KINDS = [
  { name: 'Resellers', text: 'Set up LedgerFlow for the shops and distributors in your area.' },
  { name: 'Accountants', text: 'Get tidy invoices, GST summaries and ledgers from every client.' },
  { name: 'Consultants', text: 'Help a growing business move its lists, set up its staff and learn the app.' },
  { name: 'Software makers', text: 'Connect your product with LedgerFlow.' },
];

/** The partner page with its enquiry form. */
export function PartnersPage() {
  usePageSeo({
    title: 'Partner with us | LedgerFlow',
    description: 'Work with LedgerFlow as a reseller, accountant or consultant, or ask us for a price.',
    canonicalPath: '/partners',
  });

  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PartnerFormValues>({
    resolver: zodResolver(partnerSchema),
    defaultValues: {
      partnerType: 'reseller',
    },
  });

  const onSubmit = async (values: PartnerFormValues) => {
    setServerError(null);
    setSubmittedId(null);
    try {
      const res = await apiClient.post<{ id: string }>('/public/partner-inquiries', values);
      setSubmittedId(res.id);
      reset({ partnerType: 'reseller' });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
      } else {
        setServerError('We could not send your enquiry. Please try again in a moment.');
      }
    }
  };

  return (
    <>
      <PageIntro title="Partner with LedgerFlow">
        For people who help businesses keep their books. You can use the same form to ask us for a price.
      </PageIntro>

      <div className={`${PAGE_WIDTH} pb-16 lg:pb-24 grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-x-14 gap-y-10 items-start`}>
        <dl className="border-t border-line-strong">
          {KINDS.map((k) => (
            <div key={k.name} className="py-4 border-b border-line">
              <dt className="text-lg font-semibold text-ink">{k.name}</dt>
              <dd className="text-base text-ink-secondary">{k.text}</dd>
            </div>
          ))}
        </dl>

        <form onSubmit={handleSubmit(onSubmit)} className="bg-surface border border-line-strong p-6 sm:p-8 space-y-4" noValidate>
          {submittedId && (
            <p
              role="status"
              className="p-4 rounded-md bg-status-successBg border border-status-successBorder text-sm text-status-successText"
            >
              <span className="block font-semibold">We have your enquiry</span>
              Your reference is {submittedId.slice(0, 8)}.
            </p>
          )}
          {serverError && (
            <p
              role="alert"
              className="p-4 rounded-md bg-status-errorBg border border-status-errorBorder text-sm text-status-errorText"
            >
              {serverError}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Your name" required disabled={isSubmitting} error={errors.fullName?.message} {...register('fullName')} />
            <Input
              label="Business or firm"
              required
              disabled={isSubmitting}
              error={errors.companyName?.message}
              {...register('companyName')}
            />
            <Input label="Email" type="email" required disabled={isSubmitting} error={errors.email?.message} {...register('email')} />
            <Input label="Phone" type="tel" disabled={isSubmitting} error={errors.phone?.message} {...register('phone')} />
            <Input label="City" disabled={isSubmitting} error={errors.city?.message} {...register('city')} />
            <Select
              label="You are a"
              searchable={false}
              disabled={isSubmitting}
              error={errors.partnerType?.message}
              {...register('partnerType')}
            >
              <option value="reseller">Reseller</option>
              <option value="accountant_partner">Accountant</option>
              <option value="implementation">Consultant</option>
              <option value="technology">Software maker</option>
            </Select>
          </div>
          <Textarea
            label="What do you have in mind?"
            required
            rows={4}
            disabled={isSubmitting}
            error={errors.message?.message}
            {...register('message')}
          />
          <Button type="submit" isLoading={isSubmitting}>
            Send enquiry
          </Button>
        </form>
      </div>
    </>
  );
}
