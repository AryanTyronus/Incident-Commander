import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { EASE_RESEND } from '../motion';

export type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'crit';

const TONE_MAP: Record<Tone, { color: string; bg: string; border: string }> = {
  neutral: {
    color: 'var(--status-neutral)',
    bg: 'var(--status-neutral-bg)',
    border: 'var(--status-neutral-border)',
  },
  accent: {
    color: 'var(--accent)',
    bg: 'var(--accent-soft)',
    border: 'var(--accent-border)',
  },
  ok: {
    color: 'var(--status-ok)',
    bg: 'var(--status-ok-bg)',
    border: 'var(--status-ok-border)',
  },
  warn: {
    color: 'var(--status-warn)',
    bg: 'var(--status-warn-bg)',
    border: 'var(--status-warn-border)',
  },
  crit: {
    color: 'var(--status-crit)',
    bg: 'var(--status-crit-bg)',
    border: 'var(--status-crit-border)',
  },
};

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea fallback
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', 'true');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true" className="shrink-0">
      <rect
        x="1"
        y="1"
        width="26"
        height="26"
        rx="6"
        fill="var(--bg-surface)"
        stroke="var(--border-strong)"
        strokeWidth="1.25"
      />
      <path
        d="M6.5 14h3.6l2.1-5.2 3.1 10.4 2.2-5.2h4"
        stroke="var(--text-primary)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* Button */
export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
}) {
  const base =
    variant === 'primary'
      ? 'btn-primary'
      : variant === 'secondary'
        ? 'btn-secondary'
        : variant === 'ghost'
          ? 'btn-ghost'
          : variant === 'danger'
            ? 'btn-danger'
            : 'btn-success';
  const sizing =
    size === 'sm'
      ? 'px-2.5 py-1.5 text-xs'
      : size === 'lg'
        ? 'px-5 py-2.5 text-sm'
        : 'px-3.5 py-2 text-[13px]';
  return (
    <button {...props} className={`${base} ${sizing} ${className}`}>
      {children}
    </button>
  );
}

/* Card */
export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`surface-card rounded-lg overflow-hidden ${className}`}>
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  subtitle,
  actions,
  className = '',
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`px-4 py-3.5 sm:px-5 hairline-b flex flex-wrap items-center justify-between gap-3 ${className}`}>
      <div className="min-w-0 space-y-0.5">
        <h2 className="text-[13px] font-semibold text-[var(--text-primary)] leading-5 flex items-center gap-2">
          {title}
        </h2>
        {subtitle && (
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function CardBody({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`p-4 sm:p-5 ${className}`}>{children}</div>;
}

/* Form primitives */
export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`field-input ${className}`} />;
}

export function Textarea({ className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`field-input ${className}`} />;
}

export function Select({ className = '', children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={`field-input ${className}`}>
      {children}
    </select>
  );
}

/* Badges & semantic status indicators */
export function Badge({
  children,
  tone = 'neutral',
  mono = false,
  className = '',
}: {
  children: ReactNode;
  tone?: Tone;
  mono?: boolean;
  className?: string;
}) {
  const t = TONE_MAP[tone];
  return (
    <span
      style={{ color: t.color, backgroundColor: t.bg, borderColor: t.border }}
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap shrink-0 ${
        mono ? 'font-mono tabular-nums' : ''
      } ${className}`}
    >
      {children}
    </span>
  );
}

export function StatusIndicator({ status }: { status: string }) {
  const upper = status.toUpperCase();
  const tone: Tone =
    ['RESOLVED', 'APPROVED', 'COMPLETED', 'SUCCEEDED', 'ACTIVE', 'VERIFIED', 'CONNECTED', 'OK', 'DONE'].includes(upper)
      ? 'ok'
      : ['INVESTIGATING', 'RUNNING', 'IN_PROGRESS', 'QUEUED', 'SYNTHESIZING'].includes(upper)
        ? 'accent'
        : ['AWAITING_APPROVAL', 'PENDING', 'OPEN', 'PROPOSED', 'VERIFICATION_REQUIRED'].includes(upper)
          ? 'warn'
          : ['FAILED', 'REJECTED', 'ERROR', 'REVOKED', 'BLOCKED'].includes(upper)
            ? 'crit'
            : 'neutral';
  const color = TONE_MAP[tone].color;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0" style={{ color }}>
      <span
        aria-hidden="true"
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ backgroundColor: color }}
      />
      <span className="font-medium capitalize">{status.replace(/_/g, ' ').toLowerCase()}</span>
    </span>
  );
}

export function SeverityText({ severity }: { severity: string }) {
  const upper = severity.toUpperCase();
  const color =
    upper === 'SEV1' || upper === 'CRITICAL' || upper === 'P0'
      ? 'var(--status-crit)'
      : upper === 'SEV2' || upper === 'HIGH' || upper === 'P1'
        ? 'var(--status-warn)'
        : upper === 'SEV3' || upper === 'MEDIUM'
          ? 'var(--accent)'
          : 'var(--text-muted)';
  return (
    <span className="font-mono text-xs font-medium tabular-nums whitespace-nowrap" style={{ color }}>
      {upper}
    </span>
  );
}

/* Notice banner */
export function NoticeBanner({
  tone = 'neutral',
  title,
  children,
  className = '',
}: {
  tone?: Tone;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  const t = TONE_MAP[tone];
  const Icon =
    tone === 'ok'
      ? CheckCircle2
      : tone === 'crit'
        ? XCircle
        : tone === 'warn'
          ? AlertTriangle
          : tone === 'accent'
            ? Info
            : CircleDot;
  return (
    <div
      style={{ backgroundColor: t.bg, borderColor: t.border }}
      className={`rounded-lg border px-3.5 py-2.5 flex items-start gap-2.5 ${className}`}
      role={tone === 'crit' ? 'alert' : 'status'}
    >
      <Icon className="w-4 h-4 shrink-0 mt-0.5" style={{ color: t.color }} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && (
          <div className="text-xs font-semibold" style={{ color: t.color }}>
            {title}
          </div>
        )}
        <div className="text-xs leading-relaxed text-[var(--text-primary)]">{children}</div>
      </div>
    </div>
  );
}

/* Accessible animated segmented Tabs with roving tabindex and arrow-key navigation */
export interface TabItem<K extends string> {
  key: K;
  label: string;
  count?: number;
  icon?: ReactNode;
}

export function Tabs<K extends string>({
  items,
  value,
  onChange,
  id = 'ic-tabs',
  label = 'Tabs',
}: {
  items: TabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  id?: string;
  label?: string;
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % items.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + items.length) % items.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = items.length - 1;
    if (nextIndex === null) return;
    e.preventDefault();
    const target = items[nextIndex];
    onChange(target.key);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex items-center gap-1 hairline-b overflow-x-auto"
    >
      {items.map((item, idx) => {
        const active = value === item.key;
        return (
          <button
            key={item.key}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            id={`${id}-tab-${item.key}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={`${id}-panel-${item.key}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.key)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative inline-flex items-center gap-1.5 px-3 py-2.5 text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              active
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)] ml-0.5">
                {item.count}
              </span>
            )}
            {active && (
              <motion.span
                layoutId={`${id}-underline`}
                transition={{ duration: 0.2, ease: EASE_RESEND }}
                aria-hidden="true"
                className="absolute left-0 right-0 bottom-0 h-[1.5px] bg-[var(--text-primary)]"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/* Accessible animated Dialog with focus trap, initial focus, restoration, and scroll lock */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = 'max-w-2xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  maxWidth?: string;
}) {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      const first = panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      if (first) first.focus();
      else panelRef.current?.focus();
    }, 0);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      previousFocusRef.current?.focus();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descId : undefined}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
          />
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: EASE_RESEND }}
            className={`relative z-10 w-full ${maxWidth} max-h-[90vh] flex flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden outline-none`}
          >
            <div className="px-5 py-4 hairline-b flex items-start justify-between gap-3 shrink-0">
              <div className="space-y-0.5">
                <h2 id={titleId} className="text-sm font-semibold text-[var(--text-primary)]">{title}</h2>
                {description && (
                  <p id={descId} className="text-xs text-[var(--text-muted)]">{description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                aria-label="Close dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/* Confirmation Dialog for destructive / sensitive actions */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  loading = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'success' | 'primary';
  loading?: boolean;
  children?: ReactNode;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title} description={description} maxWidth="max-w-md">
      <div className="space-y-4">
        {children}
        <div className="flex items-center justify-end gap-2 pt-2 hairline-t">
          <Button variant="secondary" type="button" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone}
            type="button"
            disabled={loading}
            onClick={() => {
              void onConfirm();
            }}
          >
            {loading ? 'Processing…' : confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/* Hover Tooltip */
export function Tooltip({
  content,
  children,
}: {
  content: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      <AnimatePresence>
        {open && (
          <motion.span
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 2 }}
            transition={{ duration: 0.14 }}
            role="tooltip"
            className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-40 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] whitespace-nowrap shadow-md"
          >
            {content}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/* Accessible Dropdown Menu with ARIA roles and arrow-key navigation */
export function DropdownMenu({
  trigger,
  children,
  align = 'right',
  direction = 'down',
}: {
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  direction?: 'down' | 'up';
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const closeMenu = () => {
    setOpen(false);
    const triggerBtn = rootRef.current?.querySelector<HTMLElement>('button');
    triggerBtn?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        rootRef.current?.querySelector<HTMLElement>('button')?.focus();
        return;
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && menuRef.current) {
        const items = Array.from(
          menuRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'),
        );
        if (items.length === 0) return;
        e.preventDefault();
        const cur = items.indexOf(document.activeElement as HTMLElement);
        const next =
          e.key === 'ArrowDown'
            ? (cur + 1) % items.length
            : (cur - 1 + items.length) % items.length;
        items[next]?.focus();
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <div
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {trigger}
      </div>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={menuRef}
            role="menu"
            initial={{ opacity: 0, y: direction === 'up' ? 6 : -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: direction === 'up' ? 4 : -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: EASE_RESEND }}
            className={`absolute z-40 min-w-[200px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1 shadow-xl ${
              align === 'right' ? 'right-0' : 'left-0'
            } ${direction === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'}`}
          >
            {children(closeMenu)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* Page header */
export function PageHeader({
  title,
  description,
  meta,
  actions,
}: {
  title: string;
  description?: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-6 hairline-b">
      <div className="min-w-0 space-y-1.5">
        {meta && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            {meta}
          </div>
        )}
        <h1 className="text-2xl sm:text-[26px] font-semibold tracking-tight text-[var(--text-primary)] leading-tight text-balance">
          {title}
        </h1>
        {description && (
          <p className="text-sm text-[var(--text-secondary)] max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

/* Code / Diff Panel */
export function CodePanel({
  label,
  meta,
  actions,
  children,
  className = '',
}: {
  label?: string;
  meta?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`code-panel rounded-lg overflow-hidden ${className}`}>
      {(label || meta || actions) && (
        <div className="px-3.5 py-2 bg-[var(--bg-secondary)] hairline-b flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0 font-mono">
            {label && <span className="text-[var(--text-primary)] font-medium truncate">{label}</span>}
            {meta && <span className="text-[var(--text-muted)] truncate">· {meta}</span>}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}

export function FormattedCodeBlock({
  content,
  sourceType,
  maxHeight = 'max-h-72',
  label = 'Code output',
}: {
  content: string;
  sourceType?: string;
  maxHeight?: string;
  label?: string;
}) {
  const isDiff = sourceType === 'GIT_DIFF' || content.startsWith('diff --git');
  const lines = content.split('\n');
  return (
    <div
      className={`${maxHeight} overflow-y-auto overflow-x-auto focus-visible:outline-2 focus-visible:outline-[var(--accent)]`}
      tabIndex={0}
      role="region"
      aria-label={label}
    >
      <pre className="py-2.5 text-xs font-mono leading-relaxed min-w-max">
        {lines.map((line, i) => {
          let style: CSSProperties | undefined;
          let textClass = 'text-[var(--text-primary)]';
          if (isDiff) {
            if (line.startsWith('+') && !line.startsWith('+++')) {
              style = { backgroundColor: 'var(--diff-add-bg)' };
              textClass = 'text-[var(--status-ok)]';
            } else if (line.startsWith('-') && !line.startsWith('---')) {
              style = { backgroundColor: 'var(--diff-del-bg)' };
              textClass = 'text-[var(--status-crit)]';
            } else if (line.startsWith('@@')) {
              textClass = 'text-[var(--accent)]';
            }
          } else if (line.includes('ERROR') || line.includes('Exception') || line.includes('CRITICAL')) {
            textClass = 'text-[var(--status-crit)]';
          } else if (line.includes('WARN')) {
            textClass = 'text-[var(--status-warn)]';
          }
          return (
            <div key={i} style={style} className="px-3.5 flex gap-3 hover:bg-[var(--bg-hover)]">
              <span className="select-none w-7 text-right text-[var(--text-muted)] tabular-nums shrink-0 opacity-75">
                {i + 1}
              </span>
              <span className={`${textClass} whitespace-pre`}>{line || ' '}</span>
            </div>
          );
        })}
      </pre>
    </div>
  );
}

/* Skeletons */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton-shimmer rounded-md ${className}`} aria-hidden="true" />;
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="divide-y divide-[var(--border-muted)]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1 max-w-md">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-2.5 w-1/3" />
          </div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

/* Empty state */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="py-14 px-6 text-center space-y-3">
      {icon && (
        <div className="mx-auto w-9 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-secondary)] flex items-center justify-center text-[var(--text-muted)]">
          {icon}
        </div>
      )}
      <div className="space-y-1 max-w-sm mx-auto">
        <div className="text-sm font-medium text-[var(--text-primary)]">{title}</div>
        {description && (
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">{description}</p>
        )}
      </div>
      {action && <div className="pt-1 flex justify-center">{action}</div>}
    </div>
  );
}

/* Theme-aware Recharts palette (WCAG AA legibility) */
export function getChartPalette(theme: 'light' | 'dark') {
  return theme === 'dark'
    ? {
        grid: '#242428',
        axis: '#9A9AA3',
        tooltipBg: '#191919',
        tooltipBorder: '#2E2E32',
        tooltipText: '#FAFAFA',
        accent: '#60A5FA',
        ok: '#4ADE80',
        warn: '#FACC15',
        crit: '#F87171',
        neutral: '#9A9AA3',
      }
    : {
        grid: '#E4E4E7',
        axis: '#52525B',
        tooltipBg: '#FFFFFF',
        tooltipBorder: '#D4D4D8',
        tooltipText: '#09090B',
        accent: '#1D4ED8',
        ok: '#15803D',
        warn: '#B45309',
        crit: '#B91C1C',
        neutral: '#5B5B63',
      };
}
