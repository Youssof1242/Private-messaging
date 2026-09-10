import React, { useEffect } from 'react';
import { Check, CheckCheck, Copy, Lock, ShieldCheck, X } from 'lucide-react';
import { cn } from '../lib/cn';
import type { Toast } from '../lib/types';

export function Avatar({
  name,
  color,
  size = 44,
  online,
  className,
}: {
  name: string;
  color: string;
  size?: number;
  online?: boolean | null;
  className?: string;
}) {
  const initials = name
    .split(/[\s_]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
  return (
    <div className={cn('relative shrink-0', className)}>
      <div
        className="flex items-center justify-center rounded-full font-semibold text-white select-none"
        style={{
          width: size,
          height: size,
          fontSize: size * 0.38,
          background: `linear-gradient(135deg, ${color}, ${color}88)`,
          boxShadow: `inset 0 0 0 1px rgba(255,255,255,0.12)`,
        }}
      >
        {initials || '?'}
      </div>
      {online != null && (
        <span
          className={cn(
            'absolute rounded-full border-2 border-bg',
            online ? 'bg-ok' : 'bg-faint'
          )}
          style={{ width: size * 0.3, height: size * 0.3, right: -1, bottom: -1 }}
        />
      )}
    </div>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 bg-black/70 anim-fade-in" onClick={onClose} />
      <div className="relative w-full sm:max-w-md bg-panel border-t sm:border border-line rounded-t-3xl sm:rounded-3xl anim-sheet max-h-[88dvh] flex flex-col">
        <div className="mx-auto mt-2.5 h-1 w-9 rounded-full bg-white/15 sm:hidden" />
        <div className="flex items-center justify-between px-5 pt-3 pb-1 shrink-0">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full text-mut hover:bg-white/5 transition-colors"
            aria-label="Close"
          >
            <X className="w-4.5 h-4.5" size={18} />
          </button>
        </div>
        <div className="px-5 pb-6 pt-1 overflow-y-auto safe-bottom">{children}</div>
      </div>
    </div>
  );
}

export function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative w-11 h-6.5 rounded-full transition-colors shrink-0',
        checked ? 'bg-brand' : 'bg-white/12'
      )}
      style={{ height: 26 }}
    >
      <span
        className="absolute top-0.5 left-0.5 w-[22px] h-[22px] rounded-full bg-white shadow transition-transform"
        style={{ transform: checked ? 'translateX(18px)' : 'translateX(0)' }}
      />
    </button>
  );
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <span
      className={cn('inline-block animate-spin rounded-full border-2 border-white/25 border-t-white', className)}
      style={{ width: size, height: size }}
    />
  );
}

export function ToastHost({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-2rem)] max-w-sm space-y-2 pointer-events-none safe-top">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            'anim-pop pointer-events-auto rounded-2xl px-4 py-3 text-sm shadow-xl border backdrop-blur-xl bg-[#1a1a26]/95',
            t.kind === 'error' && 'border-danger/30 text-red-200',
            t.kind === 'success' && 'border-ok/25 text-emerald-100',
            t.kind === 'info' && 'border-line2 text-ink'
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Ticks({ status }: { status: 'sending' | 'sent' | 'delivered' | 'read' | 'failed' }) {
  if (status === 'sending') return <span className="text-[10px] opacity-70">sending…</span>;
  if (status === 'failed') return <span className="text-danger font-semibold">!</span>;
  if (status === 'sent') return <Check size={13} strokeWidth={2.5} />;
  if (status === 'delivered') return <CheckCheck size={13} strokeWidth={2.5} />;
  return <CheckCheck size={13} strokeWidth={2.5} className="text-cyan-300" />;
}

export function ShieldBadge({ verified }: { verified: string | null }) {
  if (!verified) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-300 bg-emerald-400/10 border border-emerald-400/20 rounded-full px-1.5 py-0.5 ml-1.5 align-middle">
      <ShieldCheck size={11} /> verified
    </span>
  );
}

export function DecryptLocked() {
  return (
    <span className="inline-flex items-center gap-1 text-mut">
      <Lock size={11} /> can&apos;t decrypt
    </span>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard?.writeText(text).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex items-center gap-1.5 rounded-xl border border-line2 bg-white/5 px-3 py-1.5 text-xs font-medium text-ink hover:bg-white/10 transition-colors"
    >
      <Copy size={13} />
      {copied ? 'Copied' : label}
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  subtitle,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-16 px-8">
      <div className="w-16 h-16 rounded-3xl bg-white/4 border border-line flex items-center justify-center text-mut mb-4">
        {icon}
      </div>
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {subtitle && <p className="text-sm text-mut mt-1 max-w-[260px]">{subtitle}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
