import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastTone = 'neutral' | 'ok' | 'warn' | 'crit' | 'info';

interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (item: { title: string; description?: string; tone?: ToastTone }) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_COLOR: Record<ToastTone, string> = {
  neutral: 'var(--text-secondary)',
  ok: 'var(--status-ok)',
  warn: 'var(--status-warn)',
  crit: 'var(--status-crit)',
  info: 'var(--accent)',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const toast = useCallback(
    ({ title, description, tone = 'neutral' }: { title: string; description?: string; tone?: ToastTone }) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setItems((prev) => {
        const next = [...prev.slice(-3), { id, title, description, tone }];
        return next;
      });
      const timer = window.setTimeout(() => {
        timersRef.current.delete(id);
        setItems((prev) => prev.filter((item) => item.id !== id));
      }, 4200);
      timersRef.current.set(id, timer);
    },
    [],
  );

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="fixed bottom-4 right-4 z-[80] flex flex-col gap-2 w-[340px] max-w-[calc(100vw-2rem)] pointer-events-none"
      >
        <AnimatePresence mode="popLayout">
          {items.map((item) => {
            const Icon =
              item.tone === 'ok'
                ? CheckCircle2
                : item.tone === 'crit'
                  ? XCircle
                  : item.tone === 'warn'
                    ? AlertTriangle
                    : Info;
            return (
              <motion.div
                key={item.id}
                layout
                initial={{ opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.97 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="pointer-events-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-3 shadow-lg flex items-start gap-2.5"
                role={item.tone === 'crit' ? 'alert' : 'status'}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" style={{ color: TONE_COLOR[item.tone] }} aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-[13px] font-medium text-[var(--text-primary)] leading-snug">
                    {item.title}
                  </div>
                  {item.description && (
                    <div className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {item.description}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                  aria-label="Dismiss notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
