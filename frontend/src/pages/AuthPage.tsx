import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, Moon, ShieldCheck, Sun } from 'lucide-react';
import { EASE_RESEND } from '../components/motion';
import { BrandMark, Button, NoticeBanner } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';

export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { signInWithGoogle, authError, clearError } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const [submitting, setSubmitting] = useState(false);

  const handleGoogleSignIn = async () => {
    clearError();
    setSubmitting(true);
    try {
      await signInWithGoogle();
      navigate(mode === 'register' ? '/onboarding' : '/dashboard');
    } catch {
      // Shown via authError
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col hero-ambient">
      <header className="h-14 px-5 sm:px-6 flex items-center justify-between hairline-b bg-[var(--bg-canvas)]/80 backdrop-blur-md">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back
        </Link>
        <button
          type="button"
          onClick={toggleTheme}
          className="p-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </header>

      <div className="flex-1 flex flex-col items-center justify-center px-5 py-12">
        <motion.div
          initial={reduced ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: EASE_RESEND }}
          className="w-full max-w-[380px] space-y-6"
        >
          <div className="flex flex-col items-center text-center space-y-3">
            <BrandMark size={34} />
            <div className="space-y-1.5">
              <h1 className="text-2xl font-semibold tracking-tight">
                {mode === 'login' ? 'Sign in' : 'Create your workspace'}
              </h1>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                {mode === 'login'
                  ? 'Access your organization’s incidents, evidence, and approval queue.'
                  : 'Launch an isolated investigation workspace with signed audit history.'}
              </p>
            </div>
          </div>

          <div className="surface-card rounded-xl p-6 space-y-4">
            {authError && (
              <NoticeBanner tone="crit" title="Authentication failed">
                {authError}
              </NoticeBanner>
            )}

            <Button
              type="button"
              size="lg"
              disabled={submitting}
              onClick={() => void handleGoogleSignIn()}
              className="w-full"
            >
              {submitting
                ? 'Authenticating…'
                : mode === 'login'
                  ? 'Continue with Google'
                  : 'Create workspace with Google'}
            </Button>

            <div className="pt-4 hairline-t flex items-start gap-2.5 text-xs text-[var(--text-muted)] leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-[var(--status-ok)] shrink-0 mt-0.5" />
              <span>
                Sessions use verified Firebase ID tokens held in memory. MCP API keys are issued inside workspace settings.
              </span>
            </div>
          </div>

          <p className="text-center text-xs text-[var(--text-muted)]">
            {mode === 'login' ? (
              <>
                New to Incident Commander?{' '}
                <Link to="/register" className="text-[var(--text-primary)] font-medium hover:underline">
                  Create account
                </Link>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <Link to="/login" className="text-[var(--text-primary)] font-medium hover:underline">
                  Sign in
                </Link>
              </>
            )}
          </p>
        </motion.div>
      </div>
    </div>
  );
}
