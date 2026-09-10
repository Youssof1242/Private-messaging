import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldQuestion } from 'lucide-react';
import { engine, useEngine } from '../lib/useEngine';
import { CopyButton, Sheet } from '../components/ui';
import { groupFingerprint } from '../lib/crypto';
import { cn } from '../lib/cn';

export default function VerifySheet({
  open,
  onClose,
  peerId,
}: {
  open: boolean;
  onClose: () => void;
  peerId: string;
}) {
  const state = useEngine();
  const conv = state.conversations[peerId];
  const [fp, setFp] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    engine.getFingerprint(peerId).then((f) => {
      if (alive) setFp(f);
    });
    return () => {
      alive = false;
    };
  }, [open, peerId]);

  const verified = conv?.verified ?? null;
  const isVerified = !!fp && verified === fp;

  return (
    <Sheet open={open} onClose={onClose} title="Safety number">
      <div className="space-y-5">
        <p className="text-sm text-mut leading-relaxed">
          This number is derived from your identity key and {conv?.peerUsername ?? 'your contact'}&apos;s.
          Compare it with them in person or on another channel to make sure no one is intercepting
          your messages.
        </p>

        <div className="rounded-3xl bg-card border border-line p-5 text-center">
          {fp ? (
            <p className="font-mono text-[15px] leading-loose tracking-[0.18em] text-ink break-all">
              {groupFingerprint(fp)}
            </p>
          ) : (
            <p className="text-sm text-mut">Establish a secure chat to see the number.</p>
          )}
        </div>

        {fp && (
          <div className="flex justify-center">
            <CopyButton text={groupFingerprint(fp)} label="Copy number" />
          </div>
        )}

        {fp && (
          <button
            onClick={() => engine.setVerified(peerId, isVerified ? null : fp)}
            className={cn(
              'w-full rounded-2xl py-3.5 text-sm font-semibold border flex items-center justify-center gap-2 transition-colors',
              isVerified
                ? 'bg-emerald-400/10 border-emerald-400/30 text-emerald-200'
                : 'bg-card border-line text-ink hover:bg-white/5'
            )}
          >
            {isVerified ? (
              <>
                <ShieldCheck size={17} /> Verified — tap to unmark
              </>
            ) : (
              <>
                <ShieldQuestion size={17} /> I compared the number — mark as verified
              </>
            )}
          </button>
        )}
      </div>
    </Sheet>
  );
}
