import { lazy, Suspense, type ReactNode } from 'react';
import { MotionConfig } from 'framer-motion';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PageTransition } from './components/motion';
import { Button, NoticeBanner } from './components/ui';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import type { OrgRole } from './types/saas';

const LandingPage = lazy(() => import('./pages/LandingPage'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const DocsPage = lazy(() => import('./pages/DocsPage'));
const OnboardingPage = lazy(() => import('./pages/OnboardingPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const IncidentsPage = lazy(() => import('./pages/IncidentsPage'));
const IncidentWorkspacePage = lazy(() => import('./pages/IncidentWorkspacePage'));
const EvidenceExplorerPage = lazy(() => import('./pages/EvidenceExplorerPage'));
const TimelinePage = lazy(() => import('./pages/TimelinePage'));
const RCAPage = lazy(() => import('./pages/RCAPage'));
const RemediationCentrePage = lazy(() => import('./pages/RemediationCentrePage'));
const IntegrationsPage = lazy(() => import('./pages/IntegrationsPage'));
const OrgSettingsPage = lazy(() => import('./pages/OrgSettingsPage'));
const TeamManagementPage = lazy(() => import('./pages/TeamManagementPage'));
const UsageBillingPage = lazy(() => import('./pages/UsageBillingPage'));
const AccountSettingsPage = lazy(() => import('./pages/AccountSettingsPage'));

function RouteLoader() {
  return (
    <div className="min-h-[40vh] flex items-center justify-center text-xs font-mono text-[var(--text-muted)]">
      Loading view…
    </div>
  );
}

function ProtectedPage({
  children,
  allowedRoles,
}: {
  children: ReactNode;
  allowedRoles?: OrgRole[];
}) {
  const { user, authReady, me, loadingMe, authError, refreshMe } = useAuth();
  const { pathname } = useLocation();
  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-muted)]">
        Loading workspace…
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  let content = children;
  if (allowedRoles) {
    if (loadingMe && !me) {
      content = <RouteLoader />;
    } else if (!me) {
      content = (
        <NoticeBanner tone="crit" title="Workspace profile unavailable">
          <div className="space-y-2">
            <p>{authError ?? 'Unable to verify your role for this section.'}</p>
            <Button size="sm" variant="secondary" onClick={() => void refreshMe()}>
              Retry
            </Button>
          </div>
        </NoticeBanner>
      );
    } else if (!allowedRoles.includes(me.role)) {
      content = (
        <NoticeBanner tone="warn" title="Access restricted">
          Your current role (<span className="font-mono">{me.role}</span>) does not have permission to view this page.
          Required: {allowedRoles.join(' or ')}.
        </NoticeBanner>
      );
    }
  }

  return (
    <AppShell>
      <PageTransition key={pathname}>
        <Suspense fallback={<RouteLoader />}>{content}</Suspense>
      </PageTransition>
    </AppShell>
  );
}

function DocsRoute() {
  const { user, authReady } = useAuth();
  if (!authReady) return null;
  if (user) {
    return (
      <AppShell>
        <PageTransition>
          <Suspense fallback={<RouteLoader />}>
            <DocsPage />
          </Suspense>
        </PageTransition>
      </AppShell>
    );
  }
  return (
    <Suspense fallback={<RouteLoader />}>
      <DocsPage />
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ThemeProvider>
          <ToastProvider>
            <AuthProvider>
              <BrowserRouter>
                <Suspense fallback={<RouteLoader />}>
                  <Routes>
                    <Route path="/" element={<LandingPage />} />
                    <Route path="/login" element={<AuthPage mode="login" />} />
                    <Route path="/register" element={<AuthPage mode="register" />} />
                    <Route path="/docs" element={<DocsRoute />} />

                    <Route path="/onboarding" element={<ProtectedPage><OnboardingPage /></ProtectedPage>} />
                    <Route path="/dashboard" element={<ProtectedPage><DashboardPage /></ProtectedPage>} />
                    <Route path="/incidents" element={<ProtectedPage><IncidentsPage /></ProtectedPage>} />
                    <Route path="/incidents/:id" element={<ProtectedPage><IncidentWorkspacePage /></ProtectedPage>} />
                    <Route path="/evidence" element={<ProtectedPage><EvidenceExplorerPage /></ProtectedPage>} />
                    <Route path="/timeline" element={<ProtectedPage><TimelinePage /></ProtectedPage>} />
                    <Route path="/rca" element={<ProtectedPage><RCAPage /></ProtectedPage>} />
                    <Route path="/remediation" element={<ProtectedPage><RemediationCentrePage /></ProtectedPage>} />
                    <Route path="/integrations" element={<ProtectedPage><IntegrationsPage /></ProtectedPage>} />
                    <Route path="/settings/org" element={<ProtectedPage allowedRoles={['OWNER', 'ADMIN']}><OrgSettingsPage /></ProtectedPage>} />
                    <Route path="/settings/team" element={<ProtectedPage allowedRoles={['OWNER', 'ADMIN']}><TeamManagementPage /></ProtectedPage>} />
                    <Route path="/billing" element={<ProtectedPage><UsageBillingPage /></ProtectedPage>} />
                    <Route path="/settings/account" element={<ProtectedPage><AccountSettingsPage /></ProtectedPage>} />

                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </BrowserRouter>
            </AuthProvider>
          </ToastProvider>
        </ThemeProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
