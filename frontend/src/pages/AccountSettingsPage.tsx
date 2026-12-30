import { useNavigate } from 'react-router-dom';
import { Check, LogOut, Moon, Sun } from 'lucide-react';
import { Badge, Button, Card, CardBody, CardHeader, PageHeader } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';

export default function AccountSettingsPage() {
  const { me, user, signOutUser } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOutUser();
    navigate('/');
  };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Account Settings"
        description="Your authenticated identity, workspace role, and appearance preferences."
      />

      <Card>
        <CardHeader title="Profile" subtitle="Authenticated Firebase identity." />
        <CardBody>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
            <div>
              <dt className="text-xs text-[var(--text-muted)]">Display name</dt>
              <dd className="font-medium text-[var(--text-primary)] mt-1">
                {me?.user.display_name ?? user?.displayName ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">Email</dt>
              <dd className="font-mono text-xs text-[var(--text-primary)] mt-1.5">
                {me?.user.email ?? user?.email ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">Workspace role</dt>
              <dd className="mt-1.5">
                <Badge tone="accent" mono>
                  {me?.role ?? '—'}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-muted)]">User ID</dt>
              <dd className="font-mono text-xs text-[var(--text-muted)] mt-1.5 truncate">
                {user?.uid ?? '—'}
              </dd>
            </div>
          </dl>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Appearance" subtitle="Choose your console color theme." />
        <CardBody>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`text-left rounded-lg border p-4 cursor-pointer transition-colors ${
                theme === 'dark'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <Moon className="w-3.5 h-3.5" />
                  Dark (Default)
                </div>
                {theme === 'dark' && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
              </div>
              <div className="mt-3 flex items-center gap-1.5">
                <span className="w-6 h-5 rounded border border-[#262626]" style={{ backgroundColor: '#090909' }} />
                <span className="w-6 h-5 rounded border border-[#262626]" style={{ backgroundColor: '#0B0B0B' }} />
                <span className="w-6 h-5 rounded border border-[#262626]" style={{ backgroundColor: '#141414' }} />
                <span className="w-6 h-5 rounded border border-[#262626]" style={{ backgroundColor: '#3B82F6' }} />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`text-left rounded-lg border p-4 cursor-pointer transition-colors ${
                theme === 'light'
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <Sun className="w-3.5 h-3.5" />
                  Light
                </div>
                {theme === 'light' && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
              </div>
              <div className="mt-3 flex items-center gap-1.5">
                <span className="w-6 h-5 rounded border border-[#E4E4E7]" style={{ backgroundColor: '#FFFFFF' }} />
                <span className="w-6 h-5 rounded border border-[#E4E4E7]" style={{ backgroundColor: '#FAFAFA' }} />
                <span className="w-6 h-5 rounded border border-[#E4E4E7]" style={{ backgroundColor: '#E4E4E7' }} />
                <span className="w-6 h-5 rounded border border-[#E4E4E7]" style={{ backgroundColor: '#2563EB' }} />
              </div>
            </button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Session"
          subtitle="Sign out and clear in-memory session credentials."
          actions={
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleSignOut()}>
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </Button>
          }
        />
        <CardBody>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Your Firebase session token is never stored in cookies or local storage by Incident Commander.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
