import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Mail } from 'lucide-react';
import { api } from '../api/client';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  NoticeBanner,
  PageHeader,
  Select,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { Incident } from '../types/incident';

export default function OnboardingPage() {
  const { me, refreshMe } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [orgName, setOrgName] = useState(me?.organization.name ?? '');
  const [projectName, setProjectName] = useState('Core API');
  const [serviceName, setServiceName] = useState('core-api');
  const [environment, setEnvironment] = useState<'production' | 'staging' | 'development'>('production');
  const [seedDemo, setSeedDemo] = useState(true);
  const [inviteToken, setInviteToken] = useState('');
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (orgName.trim().length >= 2) {
        await api.patch('/api/orgs', { name: orgName.trim() });
      }
      if (projectName.trim() && serviceName.trim()) {
        await api.post('/api/projects', {
          name: projectName.trim(),
          service_name: serviceName.trim(),
          environment,
        });
      }
      await refreshMe();
      toast({ title: 'Workspace configured', tone: 'ok' });
      if (seedDemo) {
        const inc = await api.post<Incident>('/api/demo/incidents');
        navigate(`/incidents/${inc.id}`);
        return;
      }
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to finish onboarding.');
    } finally {
      setSaving(false);
    }
  };

  const handleAcceptInvite = async (e: FormEvent) => {
    e.preventDefault();
    const token = inviteToken.trim();
    if (!token) return;
    setAcceptingInvite(true);
    setError(null);
    try {
      const res = await api.post<{ org: { name: string }; role: string }>('/api/invitations/accept', {
        token,
      });
      await refreshMe();
      toast({
        title: 'Invitation accepted',
        description: `Joined ${res.org.name} as ${res.role}.`,
        tone: 'ok',
      });
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to accept invitation token.');
    } finally {
      setAcceptingInvite(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto space-y-6">
      <PageHeader
        title="Set up your workspace"
        description="Configure your organization and first monitored service, or join an existing team with an invitation token."
      />

      {error && <NoticeBanner tone="crit">{error}</NoticeBanner>}

      <Card>
        <CardHeader
          title="Initial configuration"
          subtitle="Creates your tenant identity and registers your first service."
        />
        <CardBody>
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
            <div className="space-y-1.5">
              <label htmlFor="onb-org-name" className="text-xs font-medium text-[var(--text-primary)]">
                Organization name
              </label>
              <Input
                id="onb-org-name"
                type="text"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="Acme Engineering"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="onb-project" className="text-xs font-medium text-[var(--text-primary)]">
                  First project name
                </label>
                <Input
                  id="onb-project"
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="onb-service" className="text-xs font-medium text-[var(--text-primary)]">
                  Service identifier
                </label>
                <Input
                  id="onb-service"
                  type="text"
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  className="font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onb-env" className="text-xs font-medium text-[var(--text-primary)]">
                Default environment
              </label>
              <Select
                id="onb-env"
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as 'production' | 'staging' | 'development')}
                className="font-mono"
              >
                <option value="production">production</option>
                <option value="staging">staging</option>
                <option value="development">development</option>
              </Select>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-lg bg-[var(--bg-inset)] border border-[var(--border-hairline)] cursor-pointer hover:border-[var(--border-strong)] transition-colors">
              <input
                type="checkbox"
                checked={seedDemo}
                onChange={(e) => setSeedDemo(e.target.checked)}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <div className="space-y-0.5">
                <div className="text-xs font-medium flex items-center gap-1.5 text-[var(--text-primary)]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-ok)]" />
                  Create sample payment-service incident
                </div>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  Walk through log triage, git forensics, runbook retrieval, and human-approved rollback immediately.
                </p>
              </div>
            </label>

            <div className="flex items-center justify-end gap-2 pt-3 hairline-t">
              <Button type="button" variant="ghost" onClick={() => navigate('/dashboard')}>
                Skip for now
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : 'Launch workspace'}
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={
            <>
              <Mail className="w-4 h-4 text-[var(--text-muted)]" />
              <span>Join with an invitation token</span>
            </>
          }
          subtitle="Have an invite token from an organization admin? Redeem it here."
        />
        <CardBody>
          <form onSubmit={(e) => void handleAcceptInvite(e)} className="flex flex-col sm:flex-row gap-3 items-end">
            <div className="flex-1 w-full space-y-1.5">
              <label htmlFor="onb-invite-token" className="text-xs font-medium text-[var(--text-primary)]">
                Invitation token
              </label>
              <Input
                id="onb-invite-token"
                value={inviteToken}
                onChange={(e) => setInviteToken(e.target.value)}
                placeholder="Paste invitation token…"
                className="font-mono text-xs"
                required
              />
            </div>
            <Button type="submit" variant="secondary" disabled={acceptingInvite}>
              {acceptingInvite ? 'Joining…' : 'Accept invite'}
            </Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
