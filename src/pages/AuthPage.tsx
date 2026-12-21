import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Check,
  X,
  AlertCircle,
  CheckCircle2,
  GraduationCap,
  BookOpen,
} from 'lucide-react';
import { PairwiseLogo } from '../components/Logo';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../context/AuthContext';
import {
  evaluatePassword,
  validateEmail,
  validateName,
} from '../lib/validation';
import type { UserRole } from '../lib/types';

type AuthViewMode = 'login' | 'signup' | 'forgot';

interface AuthPageProps {
  initialMode: 'login' | 'signup';
  initialRole?: UserRole;
  onSuccess: () => void;
  onBackHome: () => void;
}

export function AuthPage({
  initialMode,
  initialRole = 'student',
  onSuccess,
  onBackHome,
}: AuthPageProps) {
  const {
    loginWithEmail,
    registerWithEmail,
    pendingGoogle,
    completeGoogleRoleSelection,
    cancelGoogleOnboarding,
  } = useAuth();

  const [mode, setMode] = useState<AuthViewMode>(initialMode);
  const [role, setRole] = useState<UserRole>(initialRole);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const nameError = mode === 'signup' ? validateName(name) : null;
  const emailError = validateEmail(email);
  const pwCheck = evaluatePassword(password);
  const confirmError =
    mode === 'signup'
      ? !confirmPassword
        ? 'Please confirm your password.'
        : confirmPassword !== password
          ? 'Passwords do not match.'
          : null
      : null;

  const markTouched = (field: string) =>
    setTouched((prev) => ({ ...prev, [field]: true }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    setInfo(null);

    if (mode === 'forgot') {
      markTouched('email');
      if (emailError) return;
      setSubmitting(true);
      try {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || 'Could not process request.');
        setInfo(
          data.message ||
            'If an email/password account matches that address, a reset link has been generated.',
        );
      } catch (err) {
        setServerError(err instanceof Error ? err.message : 'Something went wrong.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'signup') {
      setTouched({
        name: true,
        email: true,
        password: true,
        confirmPassword: true,
        terms: true,
      });
      if (nameError || emailError || pwCheck.error || confirmError || !acceptedTerms) {
        return;
      }
      setSubmitting(true);
      try {
        await registerWithEmail({
          name: name.trim(),
          email: email.trim(),
          password,
          confirmPassword,
          role,
          acceptedTerms,
        });
        onSuccess();
      } catch (err) {
        setServerError(err instanceof Error ? err.message : 'Registration failed.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setTouched({ email: true, password: true });
    if (emailError || !password) return;
    setSubmitting(true);
    try {
      await loginWithEmail(email.trim(), password);
      onSuccess();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Invalid email or password.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCompleteGoogleRole() {
    const finalName = (name || pendingGoogle?.name || '').trim();
    const err = validateName(finalName);
    if (err) {
      setServerError(err);
      return;
    }
    setServerError(null);
    setSubmitting(true);
    try {
      await completeGoogleRoleSelection(role, finalName);
      onSuccess();
    } catch (e) {
      setServerError(
        e instanceof Error ? e.message : 'Could not complete setup.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  const strengthColor =
    pwCheck.score <= 2
      ? '#DC3D3A'
      : pwCheck.score === 3
        ? '#FF7139'
        : pwCheck.score === 4
          ? '#FFD447'
          : '#3765F5';

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#FAFAF7]">
      {/* Left Form Column */}
      <div className="lg:col-span-7 flex flex-col px-6 sm:px-12 py-7">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#5F6372] hover:text-[#17181D] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Home
          </button>
          <PairwiseLogo size="sm" />
        </div>

        <div className="flex-1 flex items-center justify-center py-8">
          <div className="w-full max-w-[440px]">
            <AnimatePresence mode="wait">
              {pendingGoogle ? (
                <motion.div
                  key="google-role"
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.24 }}
                >
                  <p className="text-xs font-semibold text-[#3765F5] mb-1.5">
                    Final step
                  </p>
                  <h1 className="font-display text-3xl font-bold text-[#17181D]">
                    Pick your role
                  </h1>
                  <p className="mt-2 text-sm text-[#5F6372]">
                    Signed in as{' '}
                    <span className="font-semibold text-[#17181D]">
                      {pendingGoogle.email}
                    </span>
                    . Choose how you&apos;ll use Pairwise.
                  </p>

                  <div className="mt-5">
                    <label className="block text-xs font-semibold text-[#17181D] mb-1.5">
                      Full name
                    </label>
                    <input
                      type="text"
                      maxLength={50}
                      value={name || pendingGoogle.name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#17181D]/15 rounded-xl focus:outline-none focus:border-[#3765F5] focus:ring-3 focus:ring-[#3765F5]/12 transition"
                    />
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <RolePanel
                      active={role === 'mentor'}
                      title="Mentor"
                      caption="Schedule & lead meetings"
                      accent="blue"
                      icon={<GraduationCap className="h-5 w-5" />}
                      onClick={() => setRole('mentor')}
                    />
                    <RolePanel
                      active={role === 'student'}
                      title="Student"
                      caption="Join when mentor starts"
                      accent="tangerine"
                      icon={<BookOpen className="h-5 w-5" />}
                      onClick={() => setRole('student')}
                    />
                  </div>

                  {serverError && <Banner kind="error" text={serverError} />}

                  <motion.button
                    whileTap={{ scale: 0.99 }}
                    type="button"
                    disabled={submitting}
                    onClick={handleCompleteGoogleRole}
                    className="mt-6 w-full py-3 px-4 text-sm font-semibold bg-[#17181D] text-white rounded-xl hover:bg-[#3765F5] disabled:opacity-60 transition cursor-pointer"
                  >
                    {submitting
                      ? 'Creating workspace...'
                      : `Continue as ${role === 'mentor' ? 'Mentor' : 'Student'}`}
                  </motion.button>
                  <button
                    type="button"
                    onClick={() => void cancelGoogleOnboarding()}
                    className="mt-3 w-full py-2 text-xs text-[#5F6372] hover:text-[#17181D] cursor-pointer"
                  >
                    Use a different Google account
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key={mode}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                >
                  <h1 className="font-display text-3xl sm:text-[34px] font-bold tracking-[-0.02em] text-[#17181D]">
                    {mode === 'login'
                      ? 'Good to see you again.'
                      : mode === 'signup'
                        ? 'Create your account.'
                        : 'Reset your password.'}
                  </h1>
                  <p className="mt-2 text-sm text-[#5F6372]">
                    {mode === 'login'
                      ? 'Sign in to step into your mentoring workspace.'
                      : mode === 'signup'
                        ? 'Join as a mentor who leads sessions or a student who learns alongside.'
                        : 'Enter your email address and we will queue a reset link.'}
                  </p>

                  <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
                    {mode === 'signup' && (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <RolePanel
                            active={role === 'mentor'}
                            title="Mentor"
                            caption="Schedule & lead meetings"
                            accent="blue"
                            icon={<GraduationCap className="h-4 w-4" />}
                            onClick={() => setRole('mentor')}
                          />
                          <RolePanel
                            active={role === 'student'}
                            title="Student"
                            caption="Join when mentor starts"
                            accent="tangerine"
                            icon={<BookOpen className="h-4 w-4" />}
                            onClick={() => setRole('student')}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="auth-name"
                            className="block text-xs font-semibold text-[#17181D] mb-1.5"
                          >
                            Full name
                          </label>
                          <input
                            id="auth-name"
                            type="text"
                            maxLength={50}
                            value={name}
                            onBlur={() => markTouched('name')}
                            onChange={(e) => {
                              setName(e.target.value);
                              if (!touched.name) markTouched('name');
                            }}
                            placeholder="Your full name"
                            className={`w-full px-3.5 py-2.5 text-sm bg-white border rounded-xl focus:outline-none transition ${
                              touched.name && nameError
                                ? 'border-[#DC3D3A] focus:ring-3 focus:ring-[#DC3D3A]/12'
                                : 'border-[#17181D]/15 focus:border-[#3765F5] focus:ring-3 focus:ring-[#3765F5]/12'
                            }`}
                          />
                          <FieldError text={touched.name ? nameError : null} />
                        </div>
                      </>
                    )}

                    <div>
                      <label
                        htmlFor="auth-email"
                        className="block text-xs font-semibold text-[#17181D] mb-1.5"
                      >
                        Email address
                      </label>
                      <input
                        id="auth-email"
                        type="email"
                        maxLength={120}
                        value={email}
                        onBlur={() => markTouched('email')}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (touched.email || e.target.value.includes('@')) {
                            markTouched('email');
                          }
                        }}
                        placeholder="you@example.com"
                        className={`w-full px-3.5 py-2.5 text-sm bg-white border rounded-xl focus:outline-none transition ${
                          touched.email && emailError
                            ? 'border-[#DC3D3A] focus:ring-3 focus:ring-[#DC3D3A]/12'
                            : 'border-[#17181D]/15 focus:border-[#3765F5] focus:ring-3 focus:ring-[#3765F5]/12'
                        }`}
                      />
                      <FieldError text={touched.email ? emailError : null} />
                    </div>

                    {mode !== 'forgot' && (
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label
                            htmlFor="auth-password"
                            className="block text-xs font-semibold text-[#17181D]"
                          >
                            Password
                          </label>
                          {mode === 'login' && (
                            <button
                              type="button"
                              onClick={() => {
                                setServerError(null);
                                setInfo(null);
                                setMode('forgot');
                              }}
                              className="text-xs font-semibold text-[#3765F5] hover:underline cursor-pointer"
                            >
                              Forgot password?
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            maxLength={128}
                            value={password}
                            onBlur={() => markTouched('password')}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              if (!touched.password) markTouched('password');
                            }}
                            placeholder={
                              mode === 'signup'
                                ? 'Create a strong password'
                                : 'Enter your password'
                            }
                            className={`w-full pl-3.5 pr-10 py-2.5 text-sm bg-white border rounded-xl focus:outline-none transition ${
                              mode === 'signup' && touched.password && pwCheck.error
                                ? 'border-[#DC3D3A] focus:ring-3 focus:ring-[#DC3D3A]/12'
                                : 'border-[#17181D]/15 focus:border-[#3765F5] focus:ring-3 focus:ring-[#3765F5]/12'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7A7E8C] hover:text-[#17181D] cursor-pointer"
                          >
                            {showPassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>

                        {mode === 'signup' && (
                          <div className="mt-2.5 space-y-2">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-1.5 rounded-full bg-[#17181D]/8 overflow-hidden">
                                <motion.div
                                  initial={false}
                                  animate={{
                                    width: `${(pwCheck.score / 5) * 100}%`,
                                    backgroundColor: strengthColor,
                                  }}
                                  transition={{ duration: 0.25 }}
                                  className="h-full rounded-full"
                                />
                              </div>
                              <span className="text-[11px] font-semibold text-[#5F6372] w-12 text-right">
                                {pwCheck.label === 'Empty' ? '' : pwCheck.label}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                              <RuleItem ok={pwCheck.minLength} label="8+ characters" />
                              <RuleItem ok={pwCheck.hasUpper} label="Uppercase letter" />
                              <RuleItem ok={pwCheck.hasLower} label="Lowercase letter" />
                              <RuleItem ok={pwCheck.hasNumber} label="Number (0–9)" />
                              <RuleItem ok={pwCheck.hasSpecial} label="Special symbol" />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {mode === 'signup' && (
                      <>
                        <div>
                          <label
                            htmlFor="auth-confirm"
                            className="block text-xs font-semibold text-[#17181D] mb-1.5"
                          >
                            Confirm password
                          </label>
                          <div className="relative">
                            <input
                              id="auth-confirm"
                              type={showConfirm ? 'text' : 'password'}
                              maxLength={128}
                              value={confirmPassword}
                              onBlur={() => markTouched('confirmPassword')}
                              onChange={(e) => {
                                setConfirmPassword(e.target.value);
                                if (!touched.confirmPassword)
                                  markTouched('confirmPassword');
                              }}
                              placeholder="Re-enter your password"
                              className={`w-full pl-3.5 pr-10 py-2.5 text-sm bg-white border rounded-xl focus:outline-none transition ${
                                touched.confirmPassword && confirmError
                                  ? 'border-[#DC3D3A] focus:ring-3 focus:ring-[#DC3D3A]/12'
                                  : 'border-[#17181D]/15 focus:border-[#3765F5] focus:ring-3 focus:ring-[#3765F5]/12'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirm((v) => !v)}
                              aria-label={
                                showConfirm ? 'Hide confirm password' : 'Show confirm password'
                              }
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7A7E8C] hover:text-[#17181D] cursor-pointer"
                            >
                              {showConfirm ? (
                                <EyeOff className="h-4 w-4" />
                              ) : (
                                <Eye className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                          <FieldError
                            text={touched.confirmPassword ? confirmError : null}
                          />
                        </div>

                        <label className="flex items-start gap-2.5 text-xs text-[#4F5362] cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={acceptedTerms}
                            onChange={(e) => {
                              setAcceptedTerms(e.target.checked);
                              markTouched('terms');
                            }}
                            className="mt-0.5 h-4 w-4 rounded accent-[#3765F5]"
                          />
                          <span>
                            I agree to the terms and understand that chat and
                            shared code are cleared automatically when a meeting
                            ends.
                          </span>
                        </label>
                        <FieldError
                          text={
                            touched.terms && !acceptedTerms
                              ? 'Please acknowledge the terms and privacy notice.'
                              : null
                          }
                        />
                      </>
                    )}

                    {serverError && <Banner kind="error" text={serverError} />}
                    {info && <Banner kind="success" text={info} />}

                    <motion.button
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.99 }}
                      type="submit"
                      disabled={submitting}
                      className="w-full py-3 px-4 text-sm font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] disabled:opacity-60 transition cursor-pointer"
                    >
                      {submitting
                        ? 'Working...'
                        : mode === 'login'
                          ? 'Log in'
                          : mode === 'signup'
                            ? `Create ${role === 'mentor' ? 'Mentor' : 'Student'} Account`
                            : 'Send Reset Link'}
                    </motion.button>
                  </form>

                  <p className="mt-6 text-center text-sm text-[#5F6372]">
                    {mode === 'login' ? (
                      <>
                        New to Pairwise?{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setServerError(null);
                            setInfo(null);
                            setTouched({});
                            setMode('signup');
                          }}
                          className="font-semibold text-[#3765F5] hover:underline cursor-pointer"
                        >
                          Create an account
                        </button>
                      </>
                    ) : (
                      <>
                        Already have an account?{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setServerError(null);
                            setInfo(null);
                            setTouched({});
                            setMode('login');
                          }}
                          className="font-semibold text-[#3765F5] hover:underline cursor-pointer"
                        >
                          Log in
                        </button>
                      </>
                    )}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Right Animated Brand Visual Panel */}
      <div className="hidden lg:flex lg:col-span-5 bg-[#17181D] text-white relative overflow-hidden flex-col justify-between p-12">
        <motion.div
          animate={{ y: [0, -10, 0], rotate: [0, 3, 0] }}
          transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
          aria-hidden="true"
          className="absolute top-14 right-10 px-4 py-2 rounded-xl bg-[#3765F5] font-mono text-sm font-bold text-white"
        >
          {'{ pair }'}
        </motion.div>
        <motion.div
          animate={{ y: [0, 10, 0], rotate: [0, -3, 0] }}
          transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}
          aria-hidden="true"
          className="absolute top-44 left-10 px-3 py-1.5 rounded-lg bg-[#FFD447] font-mono text-xs font-bold text-[#17181D]"
        >
          {'fn() => live'}
        </motion.div>
        <motion.div
          animate={{ y: [0, -8, 0] }}
          transition={{ duration: 6.5, repeat: Infinity, ease: 'easeInOut' }}
          aria-hidden="true"
          className="absolute bottom-36 right-14 w-24 h-24 rounded-full bg-[#C7B8FF]/25"
        />

        <div className="relative z-10">
          <p className="text-xs font-semibold text-[#B9E84B]">
            Built for 1-on-1 focus
          </p>
          <h2 className="mt-3 font-display text-4xl font-bold leading-[1.08] tracking-[-0.02em] text-white max-w-sm">
            Two minds. One live editor. Zero clutter.
          </h2>
        </div>

        <div className="relative z-10 my-8 flex items-center justify-center">
          <div className="flex items-center gap-6 p-6 rounded-2xl bg-white/8 border border-white/14">
            <div className="flex flex-col items-center gap-2">
              <Avatar name="Mentor" color="tangerine" style="geometric" size="xl" />
              <span className="text-xs font-semibold text-white/90">Mentor</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <div className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#B9E84B]" />
                <span className="h-px w-10 bg-white/60" />
                <span className="h-2 w-2 rounded-full bg-[#FFD447]" />
              </div>
              <span className="font-mono text-[10px] text-white/80">{'</>'}</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <Avatar name="Student" color="lime" style="silhouette" size="xl" />
              <span className="text-xs font-semibold text-white/90">Student</span>
            </div>
          </div>
        </div>

        <p className="relative z-10 text-xs text-white/75 leading-relaxed max-w-xs">
          Code in Python, C, C++, JavaScript, Java, TypeScript, Go, or HTML/CSS
          together. Everything clears automatically when the meeting ends.
        </p>
      </div>
    </div>
  );
}

function RolePanel({
  active,
  title,
  caption,
  accent,
  icon,
  onClick,
}: {
  active: boolean;
  title: string;
  caption: string;
  accent: 'blue' | 'tangerine';
  icon: React.ReactNode;
  onClick: () => void;
}) {
  const activeStyle =
    accent === 'blue'
      ? 'border-[#3765F5] bg-[#EBF0FF] text-[#17181D]'
      : 'border-[#FF7139] bg-[#FFF0EA] text-[#17181D]';

  return (
    <motion.button
      whileTap={{ scale: 0.98 }}
      type="button"
      onClick={onClick}
      className={`text-left p-3.5 rounded-xl border-2 transition-colors cursor-pointer ${
        active
          ? activeStyle
          : 'border-[#17181D]/10 bg-white text-[#4F5362] hover:border-[#17181D]/25'
      }`}
    >
      <div className="flex items-center gap-2 font-display font-bold text-sm">
        <span
          className={
            active
              ? accent === 'blue'
                ? 'text-[#3765F5]'
                : 'text-[#E2541C]'
              : 'text-[#5F6372]'
          }
        >
          {icon}
        </span>
        <span>{title}</span>
      </div>
      <p className="mt-1 text-[11px] text-[#5F6372] leading-snug">{caption}</p>
    </motion.button>
  );
}

function RuleItem({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 transition-colors ${
        ok ? 'text-[#3765F5] font-semibold' : 'text-[#7A7E8C]'
      }`}
    >
      {ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3 opacity-60" />}
      {label}
    </span>
  );
}

function FieldError({ text }: { text: string | null }) {
  return (
    <AnimatePresence>
      {text && (
        <motion.p
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          className="mt-1 text-[11px] font-medium text-[#DC3D3A]"
          role="alert"
        >
          {text}
        </motion.p>
      )}
    </AnimatePresence>
  );
}

function Banner({ kind, text }: { kind: 'error' | 'success'; text: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      className={`flex items-start gap-2 px-3.5 py-2.5 rounded-xl text-xs border ${
        kind === 'error'
          ? 'bg-[#FFF1F0] border-[#DC3D3A]/25 text-[#B42321]'
          : 'bg-[#EBF9C8] border-[#B9E84B] text-[#17181D]'
      }`}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      {kind === 'error' ? (
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
      ) : (
        <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
      )}
      <span>{text}</span>
    </motion.div>
  );
}
