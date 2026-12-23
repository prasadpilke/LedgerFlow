import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DocumentShowcase } from '../../components/public/DocumentShowcase';
import { Audiences } from '../../components/public/landing/Audiences';
import { Faq } from '../../components/public/landing/Faq';
import { FeatureTabs } from '../../components/public/landing/FeatureTabs';
import { HeroCopy } from '../../components/public/landing/HeroCopy';
import { HeroShowcase } from '../../components/public/landing/HeroShowcase';
import { HowItWorks } from '../../components/public/landing/HowItWorks';
import { MetricsStrip } from '../../components/public/landing/MetricsStrip';
import { ModuleExplorer } from '../../components/public/landing/ModuleExplorer';
import { Reveal } from '../../components/public/landing/motion';
import { SecurityRows } from '../../components/public/landing/SecurityRows';
import { Section, SectionLabel } from '../../components/public/landing/ui';
import { WorkflowStepper } from '../../components/public/landing/WorkflowStepper';
import '../../styles/landing.css';
import { usePageSeo } from '../../utils/seo';

export function HomePage() {
  usePageSeo({
    title: 'LedgerFlow',
    description:
      'Manage inventory, purchases, billing, GST invoices, multi-warehouse stock, and employee permissions in one connected LedgerFlow workspace.',
    canonicalPath: '/',
  });

  return (
    <div>
      {/* Full-Viewport Hero Section */}
      <section className="bg-surface border-b border-line lg:min-h-[calc(100vh-var(--navbar-height))] flex items-center">
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-12 items-center">
          <HeroCopy />
          <HeroShowcase />
        </div>
      </section>

      <MetricsStrip />
      <DocumentShowcase />

      <Section tone="white">
        <Audiences />
      </Section>
      <Section tone="light">
        <FeatureTabs />
      </Section>
      <Section tone="subtle">
        <HowItWorks />
      </Section>
      <Section tone="white">
        <WorkflowStepper />
      </Section>
      <Section tone="light">
        <ModuleExplorer />
      </Section>

      {/* Security strip, in the same deep navy as the footer */}
      <section className="py-16 lg:py-20 bg-[#0F2437]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Reveal className="mb-10">
            <p className="border-l-2 border-[#8FB5CF] pl-3 text-xs font-mono uppercase tracking-[0.14em] text-[#A8B5C0]">
              Security &amp; Architecture
            </p>
            <h2 className="mt-2.5 text-2xl sm:text-3xl font-semibold tracking-tight !text-[#FFFFFF]">
              Your Books Stay Yours
            </h2>
            <p className="mt-2.5 text-sm sm:text-base text-[#A8B5C0]">Open a row to see how each part is enforced.</p>
          </Reveal>
          <SecurityRows />
        </div>
      </section>

      <Section tone="light" width="max-w-5xl">
        <Reveal>
        <div className="bg-surface border border-line rounded-md p-7 sm:p-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <SectionLabel>Transparent Business Onboarding</SectionLabel>
            <h2 className="text-2xl font-semibold text-ink">
              Start Today or Request Custom Team Pricing
            </h2>
            <p className="text-sm text-ink-secondary leading-relaxed">
              Register directly for immediate self-service workspace setup, or connect with our team for
              custom multi-branch rollout and partner deployments.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to="/pricing"
              className="px-4 py-2.5 rounded-md border border-line-strong bg-surface text-sm font-medium text-ink hover:bg-surface-subtle"
            >
              Pricing Overview
            </Link>
            <Link
              to="/register"
              className="px-5 py-2.5 rounded-md bg-brand text-brand-on text-sm font-medium hover:bg-brand-hover"
            >
              Start Free Trial
            </Link>
          </div>
        </div>
        </Reveal>
      </Section>

      <Section tone="white">
        <Faq />
      </Section>

      {/* Final Call to Action */}
      <section className="py-16 lg:py-24 bg-surface">
        <Reveal className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-5">
          <h2 className="text-2xl sm:text-4xl font-semibold text-ink tracking-tight">
            Bring Your Business Operations Together.
          </h2>
          <p className="text-sm sm:text-base text-ink-secondary max-w-xl mx-auto">
            Launch your workspace in minutes or connect with us regarding regional partnerships.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Link
              to="/login"
              className="inline-flex items-center gap-2 h-12 px-7 rounded-md bg-brand text-brand-on text-sm sm:text-base font-medium hover:bg-brand-hover transition-colors"
            >
              Start Free with Mobile OTP
              <ArrowRight className="lf-arrow h-4 w-4" strokeWidth={1.75} />
            </Link>
            <Link
              to="/partners"
              className="inline-flex items-center gap-2 h-12 px-6 rounded-md border border-line-strong bg-surface text-sm sm:text-base font-medium text-ink hover:bg-surface-subtle transition-colors"
            >
              Partner With Us
            </Link>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
