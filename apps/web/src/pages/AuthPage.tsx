import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  ShieldCheck,
  Mail,
  User,
  ArrowRight,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  GraduationCap,
  Briefcase,
  Lock,
  ChevronLeft,
  Shield,
} from 'lucide-react';
import { Button } from '../components/common/Button';
import { useAuth } from '../features/auth/AuthContext';
import { CURRENT_TERMS_VERSION, GLOBAL_ADMIN_RESERVED_EMAIL } from '@vit-carpool/contracts';

type AuthMode = 'signin' | 'signup';
type AuthStep = 'email' | 'otp';

export const AuthPage: React.FC = () => {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [step, setStep] = useState<AuthStep>('email');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [cooldown, setCooldown] = useState<number>(0);
  const cooldownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const otpInputRef = useRef<HTMLInputElement>(null);

  const getDestinationUrl = () => {
    const searchParams = new URLSearchParams(location.search);
    const redirectQuery = searchParams.get('redirect');
    if (redirectQuery && redirectQuery.startsWith('/')) {
      return redirectQuery;
    }
    const fromState = (location.state as any)?.from;
    if (fromState) {
      if (typeof fromState === 'string') return fromState;
      if (fromState.pathname) {
        return `${fromState.pathname}${fromState.search || ''}${fromState.hash || ''}`;
      }
    }
    return '/dashboard';
  };

  // If already authenticated, redirect to dashboard or intended route
  useEffect(() => {
    if (user) {
      const destination = getDestinationUrl();
      navigate(destination, { replace: true });
    }
  }, [user, navigate, location.state, location.search]);

  // Handle session expiration notification
  useEffect(() => {
    const expiredStorage = sessionStorage.getItem('vit_session_expired');
    const expiredState = (location.state as any)?.sessionExpired;
    if (expiredStorage || expiredState) {
      sessionStorage.removeItem('vit_session_expired');
      setError('Your campus session has expired or is invalid. Please sign in again with your institutional email.');
    }
  }, [location.state]);


  // Cooldown timer interval
  useEffect(() => {
    if (cooldown > 0) {
      cooldownTimerRef.current = setInterval(() => {
        setCooldown((prev) => {
          if (prev <= 1) {
            clearInterval(cooldownTimerRef.current!);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
    };
  }, [cooldown]);

  // Auto-focus OTP input when entering OTP step
  useEffect(() => {
    if (step === 'otp') {
      setTimeout(() => otpInputRef.current?.focus(), 150);
    }
  }, [step]);

  const normalizedEmail = email.trim().toLowerCase();
  const isStudent = normalizedEmail.endsWith('@vitstudent.ac.in');
  const isFaculty = normalizedEmail.endsWith('@vit.ac.in') && !isStudent;
  const isDesignatedAdmin = normalizedEmail === GLOBAL_ADMIN_RESERVED_EMAIL;
  const isRecognizedDomain = isStudent || isFaculty || isDesignatedAdmin;

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (mode === 'signup' && !fullName.trim()) {
      setError('Please provide your full legal name for campus registration.');
      return;
    }

    if (mode === 'signup' && !termsAccepted) {
      setError('You must review and agree to the Terms & Conditions and acknowledge the Privacy Policy to register.');
      return;
    }

    if (!normalizedEmail) {
      setError('Please enter your official VIT Chennai email address.');
      return;
    }

    if (!isRecognizedDomain) {
      setError('Only official @vitstudent.ac.in (students) or @vit.ac.in (faculty) email addresses are permitted.');
      return;
    }

    setIsLoading(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          email: normalizedEmail,
          intent: mode,
          fullName: mode === 'signup' ? fullName.trim() : undefined,
          termsAccepted: mode === 'signup' ? termsAccepted : undefined,
          termsVersion: mode === 'signup' ? CURRENT_TERMS_VERSION : undefined,
        }),
      });
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        const fallback =
          res.status >= 502 && res.status <= 504
            ? 'The server is temporarily unreachable. Please try again in a moment.'
            : 'Failed to dispatch verification code. Please try again.';
        setError(data.message || fallback);
        return;
      }

      setStep('otp');
      setCooldown(data.cooldownSeconds || 30);
      setSuccessMsg(data.message || 'Verification code sent to your email.');
      if (import.meta.env.DEV && data.devOtp) {
        setOtp(data.devOtp);
      }
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        setError('Server request timed out. Please check your connection and try again.');
      } else {
        setError('Network communication failed. Please check your connection and try again.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const token = otp.trim();
    if (token.length < 6) {
      setError('Please enter the full 6-digit verification code.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: normalizedEmail,
          token,
          intent: mode,
          fullName: mode === 'signup' ? fullName.trim() : undefined,
          termsAccepted: mode === 'signup' ? termsAccepted : undefined,
          termsVersion: mode === 'signup' ? CURRENT_TERMS_VERSION : undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.message || 'Verification failed. The code may be incorrect or expired.');
        return;
      }

      login(data.token, data.user);
      const destination = getDestinationUrl();
      navigate(destination, { replace: true });
    } catch {
      setError('Verification network request failed. Please check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (cooldown > 0 || isLoading) return;
    setError(null);
    setSuccessMsg(null);
    setIsLoading(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const res = await fetch('/api/auth/resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ email: normalizedEmail, intent: mode }),
      });
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.message || 'Could not resend OTP at this time.');
        return;
      }

      setCooldown(data.cooldownSeconds || 30);
      setSuccessMsg(data.message || 'New verification code sent to your email address.');
      if (import.meta.env.DEV && data.devOtp) {
        setOtp(data.devOtp);
      }
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        setError('Server request timed out. Please check your connection.');
      } else {
        setError('Failed to resend code due to network error.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-page-container">
      <div className="auth-page-card">
        {/* Header Banner */}
        <div className="auth-card-header">
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              backgroundColor: 'var(--color-brand-100)',
              color: 'var(--color-brand-700)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 12px',
            }}
          >
            <ShieldCheck size={28} />
          </div>
          <h1 style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '6px' }}>
            {step === 'otp' ? 'Enter Verification Code' : mode === 'signin' ? 'Institutional Sign In' : 'Institutional Registration'}
          </h1>
          <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: 0, lineHeight: '1.5' }}>
            {step === 'otp'
              ? `We sent a 6-digit code to ${normalizedEmail}`
              : 'Exclusive peer carpooling for verified VIT Chennai students & faculty.'}
          </p>
        </div>

        <div className="auth-card-body">
          {/* Mode Selector Tabs (only on email step) */}
          {step === 'email' && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                backgroundColor: 'var(--bg-subtle)',
                borderRadius: '8px',
                padding: '4px',
                marginBottom: '20px',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setError(null);
                  setSuccessMsg(null);
                }}
                style={{
                  padding: '8px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: mode === 'signin' ? '#ffffff' : 'transparent',
                  color: mode === 'signin' ? 'var(--color-brand-700)' : 'var(--text-secondary)',
                  fontWeight: mode === 'signin' ? 700 : 500,
                  fontSize: '0.85rem',
                  boxShadow: mode === 'signin' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
                id="tab-auth-signin"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                  setSuccessMsg(null);
                }}
                style={{
                  padding: '8px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: mode === 'signup' ? '#ffffff' : 'transparent',
                  color: mode === 'signup' ? 'var(--color-brand-700)' : 'var(--text-secondary)',
                  fontWeight: mode === 'signup' ? 700 : 500,
                  fontSize: '0.85rem',
                  boxShadow: mode === 'signup' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
                id="tab-auth-signup"
              >
                New Registration
              </button>
            </div>
          )}

          {/* Feedback Banners */}
          {error && (
            <div
              style={{
                padding: '12px 14px',
                backgroundColor: '#fee2e2',
                border: '1px solid #fca5a5',
                borderRadius: '8px',
                color: '#991b1b',
                fontSize: '0.825rem',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                marginBottom: '16px',
              }}
              id="auth-error-alert"
            >
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>{error}</div>
            </div>
          )}

          {successMsg && (
            <div
              style={{
                padding: '12px 14px',
                backgroundColor: '#dcfce7',
                border: '1px solid #86efac',
                borderRadius: '8px',
                color: '#166534',
                fontSize: '0.825rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginBottom: '16px',
              }}
              id="auth-success-alert"
            >
              <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
              <div>{successMsg}</div>
            </div>
          )}

          {/* STEP 1: Email & Full Name Form */}
          {step === 'email' ? (
            <form onSubmit={handleRequestOtp} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {mode === 'signup' && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>
                    Full Legal Name *
                  </label>
                  <div style={{ position: 'relative' }}>
                    <div style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}>
                      <User size={16} />
                    </div>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Ramesh Kumar"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '10px 12px 10px 38px',
                        fontSize: '0.9rem',
                        borderRadius: '8px',
                        border: '1px solid var(--border-medium)',
                        outline: 'none',
                      }}
                      id="input-auth-fullname"
                    />
                  </div>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>
                  Institutional Email Address *
                </label>
                <div style={{ position: 'relative' }}>
                  <div style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}>
                    <Mail size={16} />
                  </div>
                  <input
                    type="email"
                    required
                    placeholder={mode === 'signup' ? 'name@vitstudent.ac.in or name@vit.ac.in' : 'your.email@vitstudent.ac.in'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px 10px 38px',
                      fontSize: '0.9rem',
                      borderRadius: '8px',
                      border: '1px solid var(--border-medium)',
                      outline: 'none',
                    }}
                    id="input-auth-email"
                  />
                </div>

                {/* Domain classification indicator */}
                {normalizedEmail.length > 5 && (
                  <div style={{ marginTop: '8px', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {isStudent && (
                      <span style={{ color: '#15803d', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                        <GraduationCap size={13} /> Verified Student Pattern (@vitstudent.ac.in)
                      </span>
                    )}
                    {isFaculty && (
                      <span style={{ color: '#6b21a8', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                        <Briefcase size={13} /> Verified Faculty Pattern (@vit.ac.in)
                      </span>
                    )}
                    {isDesignatedAdmin && (
                      <span style={{ color: '#0369a1', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                        <Shield size={13} /> Designated Global Administrator ({GLOBAL_ADMIN_RESERVED_EMAIL})
                      </span>
                    )}
                    {!isRecognizedDomain && (
                      <span style={{ color: '#b45309' }}>
                        Must be @vitstudent.ac.in or @vit.ac.in
                      </span>
                    )}
                  </div>
                )}
              </div>

              {mode === 'signup' && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    padding: '12px 14px',
                    backgroundColor: '#f8fafc',
                    borderRadius: '10px',
                    border: '1px solid var(--border-light, #e2e8f0)',
                  }}
                >
                  <input
                    type="checkbox"
                    id="checkbox-terms-consent"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    style={{
                      marginTop: '2px',
                      width: '18px',
                      height: '18px',
                      cursor: 'pointer',
                      accentColor: '#2563eb',
                      flexShrink: 0,
                    }}
                  />
                  <label
                    htmlFor="checkbox-terms-consent"
                    style={{ fontSize: '0.825rem', color: '#475569', lineHeight: 1.5, cursor: 'pointer' }}
                  >
                    I agree to the{' '}
                    <Link
                      to="/terms"
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: '#2563eb', fontWeight: 600, textDecoration: 'underline' }}
                    >
                      Terms &amp; Conditions
                    </Link>{' '}
                    and acknowledge the{' '}
                    <Link
                      to="/privacy"
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: '#2563eb', fontWeight: 600, textDecoration: 'underline' }}
                    >
                      Privacy Policy
                    </Link>
                    .
                  </label>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={isLoading || (mode === 'signup' && !termsAccepted)}
                rightIcon={isLoading ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
                id="btn-request-otp"
                style={{ width: '100%', marginTop: '6px' }}
              >
                {isLoading ? 'Requesting Code...' : mode === 'signin' ? 'Send Sign In Code' : 'Send Registration Code'}
              </Button>
            </form>
          ) : (
            /* STEP 2: OTP Verification Form */
            <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                    6-Digit Verification Code
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setStep('email');
                      setOtp('');
                      setError(null);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--color-brand-600)',
                      fontSize: '0.75rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '3px',
                      cursor: 'pointer',
                    }}
                  >
                    <ChevronLeft size={13} /> Edit Email
                  </button>
                </div>

                <input
                  ref={otpInputRef}
                  type="text"
                  maxLength={6}
                  required
                  placeholder="••••••"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  style={{
                    width: '100%',
                    padding: '12px',
                    fontSize: '1.4rem',
                    textAlign: 'center',
                    letterSpacing: '0.3em',
                    fontWeight: 700,
                    borderRadius: '8px',
                    border: '1px solid var(--border-medium)',
                    outline: 'none',
                  }}
                  id="input-auth-otp"
                />
                <div
                  style={{
                    marginTop: '8px',
                    fontSize: '0.75rem',
                    color: '#0369a1',
                    backgroundColor: '#f0f9ff',
                    border: '1px solid #bae6fd',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    textAlign: 'center',
                  }}
                >
                  ✉️ Check your institutional inbox for the 6-digit verification code.
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem' }}>
                <span style={{ color: 'var(--text-muted)' }}>
                  Code expires in 5 minutes
                </span>
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={cooldown > 0 || isLoading}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: cooldown > 0 ? 'var(--text-muted)' : 'var(--color-brand-600)',
                    cursor: cooldown > 0 ? 'not-allowed' : 'pointer',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                  id="btn-resend-otp"
                >
                  <RotateCcw size={12} />
                  {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend Code'}
                </button>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={isLoading || otp.length < 6}
                rightIcon={isLoading ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
                id="btn-verify-otp"
                style={{ width: '100%' }}
              >
                {isLoading ? 'Verifying...' : 'Verify & Continue'}
              </Button>
            </form>
          )}


        </div>

        {/* Footer Guarantee */}
        <div className="auth-card-footer">
          <Lock size={12} />
          <span>Automatic audience separation: Students travel with students; Faculty with faculty.</span>
        </div>
      </div>
    </div>
  );
};
