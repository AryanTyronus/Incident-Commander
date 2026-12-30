import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  BookOpen,
  Building2,
  Check,
  ChevronsUpDown,
  Clock,
  CreditCard,
  FileSearch,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plug,
  ShieldCheck,
  Sun,
  Target,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { EASE_RESEND } from './motion';
import { BrandMark, DropdownMenu, Tooltip } from './ui';

export { BrandMark };

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
}

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Operations',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/incidents', label: 'Incidents', icon: AlertCircle },
      { to: '/evidence', label: 'Evidence Explorer', icon: FileSearch },
      { to: '/timeline', label: 'Timeline', icon: Clock },
      { to: '/rca', label: 'RCA Centre', icon: Target },
      { to: '/remediation', label: 'Remediation', icon: ShieldCheck },
    ],
  },
  {
    label: 'Platform',
    items: [
      { to: '/integrations', label: 'Integrations', icon: Plug },
      { to: '/billing', label: 'Usage & Billing', icon: CreditCard },
      { to: '/docs', label: 'Docs & Agent Skill', icon: BookOpen },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { to: '/settings/org', label: 'Organization', icon: Building2, adminOnly: true },
      { to: '/settings/team', label: 'Team & RBAC', icon: Users, adminOnly: true },
      { to: '/settings/account', label: 'Account', icon: User },
    ],
  },
];

function getBreadcrumb(pathname: string): { section: string; page: string } {
  if (pathname.startsWith('/incidents/')) {
    return { section: 'Incidents', page: 'Investigation Workspace' };
  }
  if (pathname === '/onboarding') {
    return { section: 'Workspace', page: 'Onboarding' };
  }
  for (const group of NAV_GROUPS) {
    const match = group.items.find(
      (item) => pathname === item.to || (item.to !== '/dashboard' && pathname.startsWith(`${item.to}/`)),
    );
    if (match) return { section: group.label, page: match.label };
  }
  return { section: 'Console', page: 'Overview' };
}

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { me, user, signOutUser, switchOrg } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  const isAdmin = Boolean(me && (me.role === 'ADMIN' || me.role === 'OWNER'));

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const handleSignOut = async () => {
    await signOutUser();
    navigate('/');
  };

  const crumb = getBreadcrumb(pathname);
  const displayName = me?.user.display_name ?? user?.displayName ?? 'Operator';
  const email = me?.user.email ?? user?.email ?? '';
  const initial = (displayName[0] ?? email[0] ?? 'O').toUpperCase();

  const renderSidebar = (isMobile = false) => (
    <div className="flex flex-col h-full bg-[var(--bg-sidebar)] text-[var(--text-primary)] select-none">
      {/* Brand row */}
      <div className="h-14 px-4 flex items-center justify-between hairline-b shrink-0">
        <Link
          to="/dashboard"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-2.5 text-[13px] font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap"
        >
          <BrandMark size={20} />
          <span>Incident Commander</span>
        </Link>
        {isMobile && (
          <button
            type="button"
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            onClick={() => {
              setMobileOpen(false);
              menuBtnRef.current?.focus();
            }}
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Workspace selector */}
      {me?.organization && (
        <div className="px-3 pt-3 pb-2 shrink-0">
          {me.organizations && me.organizations.length > 1 ? (
            <DropdownMenu
              align="left"
              trigger={
                <button
                  type="button"
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] transition-colors cursor-pointer text-left"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                      {me.organization.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                      {me.role} · {me.organization.plan}
                    </div>
                  </div>
                  <ChevronsUpDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                </button>
              }
            >
              {(close) => (
                <div className="space-y-0.5">
                  <div className="px-2 py-1 text-[11px] text-[var(--text-muted)]">Workspaces</div>
                  {me.organizations.map(({ org, role }) => {
                    const active = org.id === me.organization.id;
                    return (
                      <button
                        key={org.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          void switchOrg(org.id);
                          close();
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs text-left hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--text-primary)] truncate">{org.name}</div>
                          <div className="text-[10px] font-mono text-[var(--text-muted)]">{role}</div>
                        </div>
                        {active && <Check className="w-3.5 h-3.5 text-[var(--text-primary)] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </DropdownMenu>
          ) : (
            <div className="px-2.5 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-muted)]">
              <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                {me.organization.name}
              </div>
              <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
                {me.role} · {me.organization.plan}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Navigation groups */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-5" aria-label="Workspace navigation">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((item) => !item.adminOnly || isAdmin);
          if (visibleItems.length === 0) return null;
          return (
            <div key={group.label} className="space-y-1">
              <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--text-muted)]">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const active =
                    pathname === item.to ||
                    (item.to !== '/dashboard' && pathname.startsWith(`${item.to}/`));
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setMobileOpen(false)}
                      className={`relative flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-[13px] transition-colors ${
                        active
                          ? 'text-[var(--text-primary)] font-medium'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId={isMobile ? 'sidebar-active-mobile' : 'sidebar-active-desktop'}
                          transition={{ duration: 0.2, ease: EASE_RESEND }}
                          aria-hidden="true"
                          className="absolute inset-0 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-hairline)]"
                        />
                      )}
                      <Icon
                        className={`relative z-10 w-4 h-4 shrink-0 ${
                          active ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="relative z-10 truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Profile menu footer */}
      <div className="p-3 hairline-t shrink-0">
        <DropdownMenu
          align="left"
          direction="up"
          trigger={
            <button
              type="button"
              className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
            >
              <span className="w-7 h-7 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-secondary)] flex items-center justify-center text-xs font-medium text-[var(--text-primary)] shrink-0">
                {initial}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-[var(--text-primary)] truncate">{displayName}</div>
                <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">{email}</div>
              </div>
              <ChevronsUpDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            </button>
          }
        >
          {(close) => (
            <div className="space-y-0.5">
              <Link
                to="/settings/account"
                role="menuitem"
                onClick={() => {
                  close();
                  setMobileOpen(false);
                }}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <User className="w-3.5 h-3.5" aria-hidden="true" />
                Account settings
              </Link>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  toggleTheme();
                  close();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                Switch to {theme === 'dark' ? 'light' : 'dark'} theme
              </button>
              <div className="my-1 hairline-t" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  void handleSignOut();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-[var(--status-crit)] hover:bg-[var(--status-crit-bg)] cursor-pointer text-left"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Sign out
              </button>
            </div>
          )}
        </DropdownMenu>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 hairline-r sticky top-0 h-screen">
        {renderSidebar(false)}
      </aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Navigation menu">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
              onClick={() => {
                setMobileOpen(false);
                menuBtnRef.current?.focus();
              }}
            />
            <motion.aside
              initial={{ x: -272 }}
              animate={{ x: 0 }}
              exit={{ x: -272 }}
              transition={{ duration: 0.24, ease: EASE_RESEND }}
              className="relative w-64 max-w-[84vw] h-full hairline-r z-10"
            >
              {renderSidebar(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 bg-[var(--bg-canvas)]/90 backdrop-blur-md hairline-b sticky top-0 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
            >
              <Menu className="w-4 h-4" />
            </button>
            <Link
              to="/dashboard"
              className="lg:hidden flex items-center gap-2 text-sm font-semibold whitespace-nowrap shrink-0"
            >
              <BrandMark size={18} />
              <span>Incident Commander</span>
            </Link>
            <div className="hidden lg:flex items-center gap-2 text-xs text-[var(--text-muted)] min-w-0">
              <span>{crumb.section}</span>
              <span aria-hidden="true">/</span>
              <span className="text-[var(--text-primary)] font-medium truncate">{crumb.page}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Tooltip content={theme === 'dark' ? 'Light theme' : 'Dark theme'}>
              <button
                type="button"
                onClick={toggleTheme}
                className="p-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer shrink-0"
                aria-label="Toggle color theme"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
            </Tooltip>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 sm:py-7 lg:px-10 lg:py-8 max-w-[1400px] w-full mx-auto">
          {children}
        </main>

        <footer className="px-4 sm:px-6 lg:px-10 py-4 hairline-t text-xs text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2">
          <span>Incident Commander</span>
          <span>Human approval required for all remediations</span>
        </footer>
      </div>
    </div>
  );
}
