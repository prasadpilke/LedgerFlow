import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileMenu } from '../components/layout/ProfileMenu';
import { BillBook } from '../components/public/BillBook';
import { RoleView } from '../components/public/RoleView';
import { WORK_AREAS } from '../config/appNavigation';
import { AuthProvider } from '../providers/AuthProvider';
import { ThemeProvider } from '../providers/ThemeProvider';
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
  it('gives every page an icon, with no repeats inside an area', () => {
    for (const area of WORK_AREAS) {
      expect(area.icon, area.label).toBeTruthy();
      const icons = area.links.map((l) => l.icon);
      expect(icons.every(Boolean), area.label).toBe(true);
      expect(new Set(icons).size, area.label).toBe(icons.length);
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
              <ThemeProvider>
                <ProfileMenu onLogout={onLogout} />
              </ThemeProvider>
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
    expect(within(menu).getByRole('menuitem', { name: 'Business settings' })).toHaveAttribute('href', '/settings/profile');

    await user.click(within(menu).getByRole('menuitem', { name: 'Edit profile' }));
    const name = await screen.findByLabelText(/Full name/);
    fireEvent.change(name, { target: { value: 'Meera Shah' } });
    fireEvent.change(screen.getByLabelText(/Designation/), { target: { value: 'Partner' } });
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => expect(button).toHaveTextContent('MS'));
    expect(apiClient.patch).toHaveBeenCalledWith(
      '/auth/profile',
      expect.objectContaining({ fullName: 'Meera Shah', designation: 'Partner' }),
    );

    await user.click(button);
    expect(screen.getByRole('menu', { name: 'Profile' })).toHaveTextContent('Meera Shah');
    expect(screen.getByRole('menu', { name: 'Profile' })).toHaveTextContent('Partner');
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
    expect(onLogout).toHaveBeenCalledOnce();
  });

  it('makes initials from the first and last name', () => {
    expect(getInitials('Asha Devi Rao')).toBe('AR');
    expect(getInitials('Prime')).toBe('P');
    expect(getInitials('Demo Owner (Test)')).toBe('DO');
  });
});

describe('Landing page', () => {
  it('fills in stock, dues and GST from the bill in the hero', () => {
    const { container } = render(<BillBook />);
    expect(container).toHaveTextContent('Total₹7,339.60');
    expect(container).toHaveTextContent('Owes now₹11,539.60');
    expect(container).toHaveTextContent('Collected so far₹19,359.60');
    expect(container).toHaveTextContent('Nothing yet');
    fireEvent.click(screen.getByRole('button', { name: 'One more White paint, 10 litre' }));
    expect(container).toHaveTextContent('Total₹9,522.60');
    expect(container).toHaveTextContent('Owes now₹13,722.60');
    expect(container).toHaveTextContent('Collected so far₹19,692.60');
    expect(container).toHaveTextContent('6 left');
    expect(container).toHaveTextContent('reorder at 6');
  });

  it('shows the menu each job gets', () => {
    render(<RoleView />);
    const job = (name: string) => within(screen.getByRole('radiogroup', { name: 'Job' })).getByRole('radio', { name });
    expect(job('Cashier')).toBeChecked();
    expect(screen.getByRole('heading', { name: 'Sell' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Setup' })).not.toBeInTheDocument();
    fireEvent.click(job('Owner'));
    expect(screen.getByRole('heading', { name: 'Setup' })).toBeInTheDocument();
  });
});
