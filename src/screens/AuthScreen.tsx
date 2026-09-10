import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, MessageCircle, Phone, ShieldCheck, User } from 'lucide-react';
import { engine } from '../lib/useEngine';
import { cn } from '../lib/cn';

function Field({
  icon,
  type = 'text',
  value,
  onChange,
  placeholder,
  autoComplete,
  error,
}: {
  icon: React.ReactNode;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  autoComplete?: string;
  error?: string;
}) {
  return (
    <div>
      <div
        className={cn(
          'flex items-center gap-3 rounded-2xl bg-card border px-4 h-13 transition-colors focus-within:border-brand/60',
          error ? 'border-danger/40' : 'border-line'
        )}
        style={{ height: 52 }}
      >
        <span className="text-mut shrink-0">{icon}</span>
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          className="flex-1 bg-transparent outline-none text-[15px] text-ink placeholder:text-faint min-w-0"
        />
      </div>
      {error && <p className="text-xs text-danger mt-1.5 ml-1">{error}</p>}
    </div>
  );
}

export default function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const validate = (): boolean => {
    const errs: Record<string, string> = {};
    const digits = phone.replace(/[\s\-().]/g, '');
    if (!/^\+?\d{7,15}$/.test(digits)) errs.phone = 'Enter a valid phone number.';
    if (mode === 'register' && !/^[A-Za-z0-9_]{3,20}$/.test(username.trim()))
      errs.username = '3-20 letters, numbers or underscores.';
    if (password.length < 8) errs.password = 'At least 8 characters.';
    if (mode === 'register' && confirm !== password) errs.confirm = "Passwords don't match.";
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validate()) return;
    setBusy(true);
    try {
      if (mode === 'register') {
        const err = await engine.register(phone, username, password);
        if (err) setError(err);
      } else {
        const err = await engine.login(phone, password);
        if (err) setError(err);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh bg-bg flex flex-col safe-top">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 -left-24 w-80 h-80 rounded-full bg-brand/25 blur-[110px]" />
        <div className="absolute top-1/3 -right-28 w-80 h-80 rounded-full bg-brand3/15 blur-[110px]" />
      </div>

      <div className="relative flex-1 flex flex-col justify-center max-w-sm w-full mx-auto px-6 py-8">
        <div className="flex flex-col items-center mb-9 anim-fade-up">
          <div className="w-16 h-16 rounded-[22px] brand-gradient flex items-center justify-center shadow-2xl shadow-brand/30 mb-4">
            <MessageCircle className="w-8 h-8 text-white" strokeWidth={2.2} />
          </div>
          <h1 className="text-3xl font-bold tracking-tight brand-text">Cipher</h1>
          <p className="text-mut text-sm mt-1.5 text-center">
            Private messenger. Every message end-to-end encrypted.
          </p>
        </div>

        <div className="anim-fade-up" style={{ animationDelay: '60ms' }}>
          <div className="flex p-1 rounded-2xl bg-card border border-line mb-6">
            {(['login', 'register'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMode(m);
                  setError(null);
                  setFieldErrors({});
                }}
                className={cn(
                  'flex-1 h-10 rounded-xl text-sm font-semibold transition-all',
                  mode === m ? 'bg-white/10 text-ink shadow-sm' : 'text-mut hover:text-ink'
                )}
              >
                {m === 'login' ? 'Log in' : 'Sign up'}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-3.5">
            <Field
              icon={<Phone size={18} />}
              type="tel"
              value={phone}
              onChange={setPhone}
              placeholder="Phone number"
              autoComplete="tel"
              error={fieldErrors.phone}
            />
            {mode === 'register' && (
              <Field
                icon={<User size={18} />}
                value={username}
                onChange={setUsername}
                placeholder="Username"
                autoComplete="username"
                error={fieldErrors.username}
              />
            )}
            <div>
              <div
                className={cn(
                  'flex items-center gap-3 rounded-2xl bg-card border px-4 transition-colors focus-within:border-brand/60',
                  fieldErrors.password ? 'border-danger/40' : 'border-line'
                )}
                style={{ height: 52 }}
              >
                <span className="text-mut shrink-0">
                  <KeyRound size={18} />
                </span>
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  className="flex-1 bg-transparent outline-none text-[15px] text-ink placeholder:text-faint min-w-0"
                />
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  className="text-mut hover:text-ink transition-colors shrink-0"
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                >
                  {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {fieldErrors.password && <p className="text-xs text-danger mt-1.5 ml-1">{fieldErrors.password}</p>}
            </div>
            {mode === 'register' && (
              <Field
                icon={<Lock size={18} />}
                type={showPw ? 'text' : 'password'}
                value={confirm}
                onChange={setConfirm}
                placeholder="Repeat password"
                autoComplete="new-password"
                error={fieldErrors.confirm}
              />
            )}

            {error && (
              <div className="rounded-xl bg-danger/10 border border-danger/25 px-4 py-3 text-sm text-red-200 anim-pop">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-13 brand-gradient rounded-2xl text-white font-semibold text-[15px] flex items-center justify-center gap-2 shadow-lg shadow-brand/25 hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-60"
              style={{ height: 52 }}
            >
              {busy ? (
                <span className="inline-block w-5 h-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
              ) : (
                <>
                  {mode === 'login' ? 'Log in' : 'Create account'}
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>

          <div className="mt-7 flex items-start gap-2.5 rounded-2xl bg-card/60 border border-line px-4 py-3.5">
            <ShieldCheck size={17} className="text-brand2 shrink-0 mt-0.5" />
            <p className="text-xs text-mut leading-relaxed">
              Your identity key is generated on this device and wrapped with your password. The
              server only ever sees encrypted messages.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
