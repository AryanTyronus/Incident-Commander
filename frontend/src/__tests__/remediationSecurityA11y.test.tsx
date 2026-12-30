import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();
const mockUseAuth = vi.fn();

vi.mock('../api/client', () => ({
  api: {
    get: (...args: unknown[]) => mockApiGet(...args),
    post: (...args: unknown[]) => mockApiPost(...args),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  getActiveToken: async () => 'token',
  getActiveOrgId: () => 'org-1',
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

import { ThemeProvider } from '../contexts/ThemeContext';
import { ToastProvider } from '../contexts/ToastContext';
import { ConfirmDialog, DropdownMenu, Tabs } from '../components/ui';
import RemediationCentrePage from '../pages/RemediationCentrePage';
import DashboardPage from '../pages/DashboardPage';

function wrap(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <ToastProvider>{ui}</ToastProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

const sampleProposal = {
  id: 'prop-1',
  incident_id: 'inc-1',
  incident_title: 'API latency spike',
  type: 'ROLLBACK',
  risk_level: 'MEDIUM',
  safety_status: 'ALLOWED_FOR_REVIEW',
  title: 'Revert suspect commit',
  description: 'Proposes reverting commit abc1234.',
  rationale: 'Temporal match',
  expected_effect: 'Restores latency',
  risks: [],
  prerequisites: [],
  commands: ['git revert --no-commit abc1234'],
  patch_summary: '',
  status: 'PROPOSED',
  requires_approval: true,
  execution_enabled: false,
  created_at: '2026-12-01T00:00:00Z',
};

describe('RBAC default-deny and remediation approval flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hides approve/reject buttons when auth profile me is null (default-deny)', async () => {
    mockUseAuth.mockReturnValue({ me: null, user: null });
    mockApiGet.mockResolvedValue({ proposals: [sampleProposal] });
    wrap(<RemediationCentrePage />);
    expect(await screen.findByText('Revert suspect commit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve decision/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reject/i })).not.toBeInTheDocument();
  });

  it('hides approve/reject buttons for VIEWER role', async () => {
    mockUseAuth.mockReturnValue({ me: { role: 'VIEWER', user: { email: 'v@example.com' } }, user: { uid: 'u1' } });
    mockApiGet.mockResolvedValue({ proposals: [sampleProposal] });
    wrap(<RemediationCentrePage />);
    expect(await screen.findByText('Revert suspect commit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve decision/i })).not.toBeInTheDocument();
  });

  it('opens ConfirmDialog and displays single-use approval token once on approve', async () => {
    const user = userEvent.setup();
    mockUseAuth.mockReturnValue({ me: { role: 'ENGINEER', user: { email: 'e@example.com' } }, user: { uid: 'u2' } });
    mockApiGet.mockResolvedValue({ proposals: [sampleProposal] });
    mockApiPost.mockResolvedValue({
      message: 'Approved',
      approval_token: 'tok-single-use-xyz',
      approval_token_id: 'jti-123',
      approval_token_expires_at: '2026-12-01T01:00:00Z',
    });

    wrap(<RemediationCentrePage />);
    await user.click(await screen.findByRole('button', { name: /approve decision/i }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Approve remediation decision\?/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/reason/i), 'Verified in staging');
    await user.click(screen.getByRole('button', { name: /confirm approval/i }));

    await waitFor(() => {
      expect(mockApiPost).toHaveBeenCalledWith('/api/remediations/prop-1/approve', {
        reason: 'Verified in staging',
      });
    });
    expect(await screen.findByText('tok-single-use-xyz')).toBeInTheDocument();

    // Closing the modal removes the raw token from the DOM
    await user.click(screen.getByRole('button', { name: /^done$/i }));
    await waitFor(() => {
      expect(screen.queryByText('tok-single-use-xyz')).not.toBeInTheDocument();
    });
  });

  it('renders error banner with Retry button instead of fake zero KPIs on Dashboard failure', async () => {
    mockUseAuth.mockReturnValue({ me: { role: 'ENGINEER', user: { email: 'e@example.com' } }, user: { uid: 'u2' } });
    mockApiGet.mockRejectedValueOnce(new Error('Database unavailable'));
    wrap(<DashboardPage />);
    expect(await screen.findByText('Database unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Active incidents')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});

describe('Accessible interactive primitives', () => {
  it('supports ArrowRight, ArrowLeft, Home, End keyboard navigation on Tabs', async () => {
    function DemoTabs() {
      const [val, setVal] = useState<'a' | 'b' | 'c'>('a');
      return (
        <div>
          <Tabs
            id="demo-tabs"
            value={val}
            onChange={setVal}
            items={[
              { key: 'a', label: 'Alpha' },
              { key: 'b', label: 'Beta' },
              { key: 'c', label: 'Gamma' },
            ]}
          />
          <div role="tabpanel" id={`demo-tabs-panel-${val}`} aria-labelledby={`demo-tabs-tab-${val}`}>
            Panel {val}
          </div>
        </div>
      );
    }
    wrap(<DemoTabs />);
    const tabA = screen.getByRole('tab', { name: 'Alpha' });
    tabA.focus();
    fireEvent.keyDown(tabA, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Beta' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Beta' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'Gamma' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Gamma' }), { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'Alpha' })).toHaveAttribute('aria-selected', 'true');
  });

  it('closes ConfirmDialog on Escape and locks body scroll while open', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <ConfirmDialog
        open
        onClose={onClose}
        onConfirm={vi.fn()}
        title="Confirm action"
        description="Are you sure?"
      />,
    );
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <ConfirmDialog
        open={false}
        onClose={onClose}
        onConfirm={vi.fn()}
        title="Confirm action"
        description="Are you sure?"
      />,
    );
    expect(document.body.style.overflow).toBe('');
  });

  it('opens DropdownMenu with ARIA attributes and closes on Escape', async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu
        trigger={<button type="button">Actions</button>}
        align="left"
      >
        {(close) => (
          <>
            <button type="button" role="menuitem" onClick={close}>Item 1</button>
            <button type="button" role="menuitem" onClick={close}>Item 2</button>
          </>
        )}
      </DropdownMenu>,
    );
    const trigger = screen.getByRole('button', { name: 'Actions' });
    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
  });

  it('passes axe-core checks in both dark and light themes on RemediationCentrePage', async () => {
    mockUseAuth.mockReturnValue({ me: { role: 'ENGINEER', user: { email: 'e@example.com' } }, user: { uid: 'u2' } });
    mockApiGet.mockResolvedValue({ proposals: [sampleProposal] });

    for (const theme of ['dark', 'light'] as const) {
      document.documentElement.setAttribute('data-theme', theme);
      const { container, unmount } = wrap(<RemediationCentrePage />);
      await screen.findByText('Revert suspect commit');
      const results = await axe.run(container, {
        rules: {
          // jsdom lacks computed CSS layout/colors for color-contrast
          'color-contrast': { enabled: false },
          region: { enabled: false },
        },
      });
      expect(results.violations, `axe violations in ${theme} theme`).toEqual([]);
      unmount();
    }
  });
});
