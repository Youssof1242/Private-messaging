import { useState } from 'react';
import { ArrowRight, LockKeyhole, LogOut } from 'lucide-react';
import { engine, useEngine } from '../lib/useEngine';

export default function UnlockScreen() {
  const state = useEngine();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await engine.unlock(password);
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <div className="min-h-dvh bg-bg flex flex-col items-center justify-center px-6 safe-top">
      <div className="w-full max-w-xs text-center">
        <div className="w-16 h-16 mx-auto rounded-[22px] bg-card border border-line flex items-center justify-center mb-5">
          <LockKeyhole className="w-7 h-7 text-brand2" />
        </div>
        <h1 className="text-xl font-bold text-ink mb-1">Cipher is locked</h1>
        <p className="text-sm text-mut mb-7">
          Enter your password to unlock {state.profile?.username ?? 'your account'}.
        </p>
        <form onSubmit={submit} className="space-y-3">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoFocus
            className="w-full rounded-2xl bg-card border border-line px-4 text-[15px] text-ink placeholder:text-faint outline-none focus:border-brand/60 transition-colors"
            style={{ height: 52 }}
          />
          {error && <p className="text-xs text-danger">{error}</p>}
          <button
            type="submit"
            disabled={busy || !password}
            className="w-full brand-gradient rounded-2xl text-white font-semibold flex items-center justify-center gap-2 hover:brightness-110 transition-all disabled:opacity-50"
            style={{ height: 52 }}
          >
            {busy ? (
              <span className="inline-block w-5 h-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            ) : (
              <>
                Unlock <ArrowRight size={16} />
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => engine.logout()}
            className="w-full text-sm text-mut hover:text-ink transition-colors flex items-center justify-center gap-1.5 py-2"
          >
            <LogOut size={14} /> Log out
          </button>
        </form>
      </div>
    </div>
  );
}
