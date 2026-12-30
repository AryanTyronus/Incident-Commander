import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Mail, RefreshCw, Trash2, UserPlus, Users } from 'lucide-react';
import { api } from '../api/client';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CodePanel,
  ConfirmDialog,
  copyToClipboard,
  Dialog,
  EmptyState,
  Input,
  NoticeBanner,
  PageHeader,
  Select,
  SkeletonRows,
  StatusIndicator,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { InvitationInfo, OrgMember, OrgRole } from '../types/saas';

interface CreateInvitationResponse {
  invitation: InvitationInfo;
  invitation_token: string;
}

type PendingAction =
  | { kind: 'remove-member'; member: OrgMember }
  | { kind: 'revoke-invite'; invite: InvitationInfo }
  | { kind: 'change-role'; member: OrgMember; nextRole: OrgRole };

export default function TeamManagementPage() {
  const { me } = useAuth();
  const { toast } = useToast();
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [invitations, setInvitations] = useState<InvitationInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'ENGINEER' | 'VIEWER'>('ENGINEER');
  const [error, setError] = useState<string | null>(null);
  const [issuedInvite, setIssuedInvite] = useState<{ email: string; role: OrgRole; token: string; expiresAt: string } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const isOwner = me?.role === 'OWNER';
  const canManage = Boolean(me && (me.role === 'OWNER' || me.role === 'ADMIN'));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const membersPromise = api.get<{ members: OrgMember[] }>('/api/orgs/members');
      const invitesPromise = canManage
        ? api.get<{ invitations: InvitationInfo[] }>('/api/orgs/invitations')
        : Promise.resolve({ invitations: [] as InvitationInfo[] });
      const [mRes, iRes] = await Promise.all([membersPromise, invitesPromise]);
      setMembers(mRes.members);
      setInvitations(iRes.invitations);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load team directory.');
    } finally {
      setLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateInvitation = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.post<CreateInvitationResponse>('/api/orgs/invitations', {
        email: email.trim(),
        role,
      });
      setEmail('');
      setCopiedToken(false);
      setIssuedInvite({
        email: res.invitation.email,
        role: res.invitation.role,
        token: res.invitation_token,
        expiresAt: res.invitation.expires_at,
      });
      toast({ title: 'Invitation created', description: `Issued expiring invite for ${res.invitation.email}.`, tone: 'ok' });
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Failed to create invitation.';
      setError(text);
      toast({ title: 'Invite failed', description: text, tone: 'crit' });
    } finally {
      setSubmitting(false);
    }
  };

  const executePendingAction = async () => {
    if (!pendingAction) return;
    setBusyAction(true);
    setError(null);
    try {
      if (pendingAction.kind === 'remove-member') {
        await api.delete(`/api/orgs/members/${pendingAction.member.user_id}`);
        toast({ title: 'Member removed', description: pendingAction.member.email, tone: 'neutral' });
      } else if (pendingAction.kind === 'revoke-invite') {
        await api.delete(`/api/orgs/invitations/${pendingAction.invite.id}`);
        toast({ title: 'Invitation revoked', description: pendingAction.invite.email, tone: 'neutral' });
      } else if (pendingAction.kind === 'change-role') {
        await api.patch(`/api/orgs/members/${pendingAction.member.user_id}`, {
          role: pendingAction.nextRole,
        });
        toast({
          title: 'Role updated',
          description: `${pendingAction.member.email} is now ${pendingAction.nextRole}.`,
          tone: 'ok',
        });
      }
      setPendingAction(null);
      await load();
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Action failed.';
      setError(text);
      toast({ title: 'Action failed', description: text, tone: 'crit' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleCopyInviteToken = async () => {
    if (!issuedInvite) return;
    const ok = await copyToClipboard(issuedInvite.token);
    if (ok) {
      setCopiedToken(true);
      toast({ title: 'Invitation token copied', tone: 'ok' });
    } else {
      toast({ title: 'Copy failed', description: 'Select and copy the token manually.', tone: 'warn' });
    }
  };

  const canModifyMember = (target: OrgMember): boolean => {
    if (!canManage) return false;
    if (target.role === 'OWNER') return false;
    // ADMIN cannot modify another ADMIN (matches server-side RBAC policy)
    if (!isOwner && target.role === 'ADMIN') return false;
    return true;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team & RBAC"
        description="Issue expiring invitations and manage organization-scoped roles. Users join only after accepting a valid token with a matching verified email."
      />

      {error && (
        <NoticeBanner tone="crit">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </Button>
          </div>
        </NoticeBanner>
      )}

      {canManage && (
        <Card>
          <CardHeader
            title="Create invitation"
            subtitle="Generates a single-use expiring token tied to the invitee's email address."
          />
          <CardBody>
            <form onSubmit={(e) => void handleCreateInvitation(e)} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div className="md:col-span-2 space-y-1.5">
                <label htmlFor="invite-email" className="text-xs font-medium text-[var(--text-secondary)]">
                  Invitee email
                </label>
                <Input
                  id="invite-email"
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@company.com"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="invite-role" className="text-xs font-medium text-[var(--text-secondary)]">
                  Role
                </label>
                <Select
                  id="invite-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'ADMIN' | 'ENGINEER' | 'VIEWER')}
                  className="font-mono text-xs"
                >
                  {isOwner && <option value="ADMIN">ADMIN</option>}
                  <option value="ENGINEER">ENGINEER</option>
                  <option value="VIEWER">VIEWER</option>
                </Select>
              </div>
              <Button type="submit" variant="primary" disabled={submitting} className="w-full md:w-auto justify-center">
                <UserPlus className="w-3.5 h-3.5" />
                {submitting ? 'Issuing…' : 'Issue invite'}
              </Button>
            </form>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader
          title={
            <>
              <Users className="w-4 h-4 text-[var(--text-muted)]" />
              <span>Organization directory</span>
              <Badge tone="neutral" mono>
                {members.length}
              </Badge>
            </>
          }
          subtitle="Active members scoped strictly to this tenant."
        />
        {loading ? (
          <SkeletonRows rows={4} />
        ) : members.length === 0 ? (
          <EmptyState
            icon={<Users className="w-4 h-4" />}
            title="No team members yet"
            description="Issue invitations to onboard engineers and viewers."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs bg-[var(--bg-secondary)] text-[var(--text-muted)] hairline-b">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Member</th>
                  <th className="py-2.5 px-4 font-medium">Email</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  const editable = canModifyMember(m);
                  return (
                    <tr key={m.user_id} className="data-row">
                      <td className="py-3 px-5 font-medium text-[var(--text-primary)] text-[13px]">
                        {m.display_name}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-[var(--text-secondary)]">
                        {m.email}
                      </td>
                      <td className="py-3 px-4">
                        {editable ? (
                          <Select
                            aria-label={`Role for ${m.email}`}
                            value={m.role}
                            onChange={(e) => {
                              const nextRole = e.target.value as OrgRole;
                              if (nextRole !== m.role) {
                                setPendingAction({ kind: 'change-role', member: m, nextRole });
                              }
                            }}
                            className="w-auto py-1 px-2 font-mono text-xs"
                          >
                            {isOwner && <option value="ADMIN">ADMIN</option>}
                            <option value="ENGINEER">ENGINEER</option>
                            <option value="VIEWER">VIEWER</option>
                          </Select>
                        ) : (
                          <Badge tone={m.role === 'OWNER' ? 'accent' : 'neutral'} mono>
                            {m.role}
                          </Badge>
                        )}
                      </td>
                      <td className="py-3 px-5 text-right">
                        {editable && (
                          <button
                            type="button"
                            onClick={() => setPendingAction({ kind: 'remove-member', member: m })}
                            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--status-crit)] hover:bg-[var(--status-crit-bg)] transition-colors cursor-pointer"
                            aria-label={`Remove ${m.email}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {canManage && (
        <Card>
          <CardHeader
            title={
              <>
                <Mail className="w-4 h-4 text-[var(--text-muted)]" />
                <span>Pending &amp; recent invitations</span>
                <Badge tone="neutral" mono>
                  {invitations.length}
                </Badge>
              </>
            }
            subtitle="Only SHA-256 token hashes are stored on the server."
          />
          {invitations.length === 0 ? (
            <EmptyState
              icon={<Mail className="w-4 h-4" />}
              title="No invitations issued"
              description="Use the form above to generate an expiring invitation token."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] hairline-b">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Email</th>
                    <th className="py-2.5 px-3 font-medium">Role</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">Expires</th>
                    <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invitations.map((inv) => (
                    <tr key={inv.id} className="data-row">
                      <td className="py-2.5 px-5 font-mono text-[var(--text-primary)]">{inv.email}</td>
                      <td className="py-2.5 px-3">
                        <Badge tone="neutral" mono>{inv.role}</Badge>
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusIndicator status={inv.status} />
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                        {new Date(inv.expires_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-5 text-right">
                        {inv.status === 'PENDING' && (
                          <button
                            type="button"
                            onClick={() => setPendingAction({ kind: 'revoke-invite', invite: inv })}
                            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--status-crit)] hover:bg-[var(--status-crit-bg)] transition-colors cursor-pointer"
                            aria-label={`Revoke invitation for ${inv.email}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Dialog
        open={Boolean(issuedInvite)}
        onClose={() => {
          setIssuedInvite(null);
          setCopiedToken(false);
        }}
        title="Invitation token issued"
        description="Shown once only. Share securely with the invitee so they can accept it during onboarding."
      >
        {issuedInvite && (
          <div className="space-y-4">
            <div className="text-xs text-[var(--text-secondary)] space-y-1">
              <div>
                Email: <span className="font-mono text-[var(--text-primary)]">{issuedInvite.email}</span>
              </div>
              <div>
                Role: <Badge tone="accent" mono>{issuedInvite.role}</Badge>
              </div>
            </div>
            <CodePanel
              label="Invitation token"
              meta={`Expires ${new Date(issuedInvite.expiresAt).toLocaleString()}`}
              actions={
                <Button variant="ghost" size="sm" onClick={() => void handleCopyInviteToken()}>
                  {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedToken ? 'Copied' : 'Copy'}
                </Button>
              }
            >
              <pre
                tabIndex={0}
                role="region"
                aria-label="Invitation token"
                className="p-3.5 text-xs font-mono text-[var(--text-primary)] break-all whitespace-pre-wrap select-all"
              >
                {issuedInvite.token}
              </pre>
            </CodePanel>
            <div className="flex justify-end pt-2 hairline-t">
              <Button
                onClick={() => {
                  setIssuedInvite(null);
                  setCopiedToken(false);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onClose={() => !busyAction && setPendingAction(null)}
        onConfirm={() => void executePendingAction()}
        loading={busyAction}
        tone={pendingAction?.kind === 'change-role' ? 'primary' : 'danger'}
        title={
          pendingAction?.kind === 'remove-member'
            ? 'Remove team member?'
            : pendingAction?.kind === 'revoke-invite'
              ? 'Revoke invitation?'
              : 'Change member role?'
        }
        description={
          pendingAction?.kind === 'remove-member'
            ? `Revokes ${pendingAction.member.email}'s access to this organization immediately.`
            : pendingAction?.kind === 'revoke-invite'
              ? `Invalidates the pending invitation token for ${pendingAction.invite.email}.`
              : pendingAction
                ? `Updates ${pendingAction.member.email} from ${pendingAction.member.role} to ${pendingAction.nextRole}.`
                : ''
        }
        confirmLabel={
          pendingAction?.kind === 'remove-member'
            ? 'Remove member'
            : pendingAction?.kind === 'revoke-invite'
              ? 'Revoke invite'
              : 'Update role'
        }
      />
    </div>
  );
}
