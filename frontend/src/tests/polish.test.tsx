import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Faq } from '../components/public/landing/Faq';
import { FeatureTabs } from '../components/public/landing/FeatureTabs';
import { HeroCopy } from '../components/public/landing/HeroCopy';
import { HeroShowcase } from '../components/public/landing/HeroShowcase';
import { HowItWorks } from '../components/public/landing/HowItWorks';
import { ProfileMenu } from '../components/layout/ProfileMenu';
import { NAV_GROUPS } from '../config/appNavigation';
import { AuthProvider } from '../providers/AuthProvider';
import { ToastProvider } from '../providers/ToastProvider';
import { apiClient } from '../services/apiClient';
import { getInitials } from '../utils/format';

vi.mock('../services/apiClient', async () => {
  const actual = await vi.importActual<typeof import('../services/apiClient')>('../services/apiClient');
  return { ...actual, apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } };
});

const profile = {
  id: 'u1',
  fullName: 'Asha Rao',
  mobileNumber: '+919876543210',
  email: null as string | null,
  emailEditable: true,
  designation: null as string | null,
  avatarInitials: null,
  avatarUrl: null,
};

describe('Navigation icons', () => {
  it('gives every item an icon, with no repeats inside a group', () => {
    for (const group of NAV_GROUPS) {
      expect(group.icon, group.label).toBeTruthy();
      const icons = (group.children ?? []).map((c) => c.icon);
      expect(icons.every(Boolean), group.label).toBe(true);
      expect(new Set(icons).size, group.label).toBe(icons.length);
    }
  });
});

describe('Profile menu', () => {
  let saved = { ...profile };

  beforeEach(() => {
    saved = { ...profile };
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === '/auth/profile') return saved;
      return {
        user: { ...saved, emailVerified: false, role: 'USER' },
        memberships: [
          { membershipId: 'm1', organizationId: 'o1', organizationName: 'Rao Traders', isOwner: true, isActive: true, designation: saved.designation },
        ],
        activeOrganizationId: 'o1',
        roles: ['business_owner'],
        permissions: ['settings:view'],
        requiresOnboarding: false,
      };
    });
    vi.mocked(apiClient.patch).mockImplementation(async (_url: string, body?: unknown) => {
      saved = { ...saved, ...(body as object) };
      return saved;
    });
  });

  it('shows who is signed in, saves an edit and updates the header without a reload', async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <ToastProvider>
            <AuthProvider>
              <ProfileMenu onLogout={onLogout} />
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const button = await screen.findByRole('button', { name: 'Your profile' });
    expect(button).toHaveTextContent('AR');

    await user.click(button);
    const menu = screen.getByRole('menu', { name: 'Profile' });
    expect(menu).toHaveTextContent('Business Owner');
    expect(menu).toHaveTextContent('+91 98765 43210');
    expect(within(menu).getByRole('menuitem', { name: 'Business Settings' })).toHaveAttribute('href', '/settings/profile');

    await user.click(within(menu).getByRole('menuitem', { name: 'Edit Profile' }));
    const name = await screen.findByLabelText(/Full Name/);
    fireEvent.change(name, { target: { value: 'Meera Shah' } });
    fireEvent.change(screen.getByLabelText(/Designation/), { target: { value: 'Partner' } });
    await user.click(screen.getByRole('button', { name: 'Save Profile' }));

    await waitFor(() => expect(button).toHaveTextContent('Meera Shah'));
    expect(button).toHaveTextContent('Partner');
    expect(button).toHaveTextContent('MS');
    expect(apiClient.patch).toHaveBeenCalledWith(
      '/auth/profile',
      expect.objectContaining({ fullName: 'Meera Shah', designation: 'Partner' }),
    );

    await user.click(button);
    await user.click(screen.getByRole('menuitem', { name: 'Log Out' }));
    expect(onLogout).toHaveBeenCalledOnce();
  });

  it('makes initials from the first and last name', () => {
    expect(getInitials('Asha Devi Rao')).toBe('AR');
    expect(getInitials('Prime')).toBe('P');
    expect(getInitials('Demo Owner (Test)')).toBe('DO');
  });
});

describe('Landing page', () => {
  it('shares one bill between the hero tabs', () => {
    render(<HeroShowcase />);
    const bill = screen.getByRole('tabpanel');
    expect(bill).toHaveTextContent('₹21,240.00');
    fireEvent.click(within(bill).getByRole('button', { name: 'Increase quantity' }));
    expect(bill).toHaveTextContent('₹24,780.00');
    fireEvent.click(screen.getByRole('tab', { name: 'Live Stock' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('120 PCS');
    fireEvent.click(screen.getByRole('tab', { name: 'Create Bill' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finalize bill' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Live Stock' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('92 PCS');
    fireEvent.click(screen.getByRole('tab', { name: 'WhatsApp Share' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Amount: ₹24,780.00');
  });

  it('cycles the hero phrase, and holds it while hovered or focused', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(
        <MemoryRouter>
          <HeroCopy />
        </MemoryRouter>,
      );
      const phrase = () => container.querySelector('[data-state="active"]')?.textContent;
      const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
      expect(phrase()).toBe('GST Billing in 15 Seconds');
      wait(3300);
      expect(phrase()).toBe('Multi-Godown Stock Control');
      fireEvent.mouseEnter(container.firstElementChild!);
      wait(10_000);
      expect(phrase()).toBe('Multi-Godown Stock Control');
      fireEvent.mouseLeave(container.firstElementChild!);
      wait(3300);
      expect(phrase()).toBe('Instant WhatsApp PDF Sharing');
      fireEvent.focus(screen.getByRole('link', { name: /Mobile OTP/ }));
      wait(10_000);
      expect(phrase()).toBe('Instant WhatsApp PDF Sharing');
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves between feature tabs with the arrow keys and works out IGST', () => {
    render(<FeatureTabs />);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Multi-Business Isolation' }), { key: 'ArrowDown' });
    const godowns = screen.getByRole('tab', { name: 'Multi-Warehouse Stock' });
    expect(godowns).toHaveAttribute('aria-selected', 'true');
    expect(godowns).toHaveFocus();
    fireEvent.click(screen.getByRole('tab', { name: 'Fast GST Billing' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('CGST (9%)');
    fireEvent.click(screen.getByRole('button', { name: 'Karnataka' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('IGST (18%)₹1,800.00');
  });

  it('advances the steps by itself until one is picked', () => {
    render(<HowItWorks />);
    const steps = screen.getAllByRole('button');
    fireEvent.animationEnd(screen.getByTestId('step-progress-1'));
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('step-progress-2')).toHaveAttribute('data-state', 'running');
    fireEvent.click(steps[2]);
    expect(steps[2]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('step-progress-3')).toHaveAttribute('data-state', 'held');
  });

  it('opens one question at a time', () => {
    render(<Faq />);
    const [first, second] = screen.getAllByRole('button');
    expect(first).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(second);
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(second).toHaveAttribute('aria-expanded', 'true');
  });
});
