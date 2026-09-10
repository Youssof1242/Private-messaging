import { Handshake, Info, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { engine, useEngine } from '../lib/useEngine';
import { Avatar, Sheet, Switch } from '../components/ui';

export default function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const state = useEngine();
  const profile = state.profile;

  return (
    <Sheet open={open} onClose={onClose} title="Settings">
      <div className="space-y-4">
        {profile && (
          <div className="flex items-center gap-3.5 rounded-3xl bg-card border border-line p-4">
            <Avatar name={profile.username} color={profile.color} size={52} />
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-ink truncate">{profile.username}</p>
              <p className="text-xs text-mut font-mono mt-0.5">{profile.phone}</p>
            </div>
            <ShieldCheck size={18} className="text-emerald-300 ml-auto shrink-0" />
          </div>
        )}

        <div className="rounded-2xl bg-card/60 border border-line px-4 py-4">
          <div className="flex items-center gap-3">
            <Handshake size={18} className="text-brand2 shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-ink">Auto-accept secure chats</p>
              <p className="text-xs text-mut mt-0.5">
                Automatically complete encrypted handshakes from new contacts.
              </p>
            </div>
            <Switch checked={state.settings.autoAccept} onChange={(v) => engine.setAutoAccept(v)} />
          </div>
        </div>

        <button
          onClick={() => {
            engine.lock();
            onClose();
          }}
          className="w-full flex items-center gap-3 rounded-2xl bg-card/60 border border-line px-4 py-3.5 hover:bg-white/5 transition-colors"
        >
          <Lock size={18} className="text-amber-300" />
          <span className="flex-1 text-left text-sm font-medium text-ink">Lock app</span>
        </button>

        <button
          onClick={() => {
            onClose();
            engine.logout();
          }}
          className="w-full flex items-center gap-3 rounded-2xl bg-danger/8 border border-danger/25 px-4 py-3.5 hover:bg-danger/15 transition-colors"
        >
          <LogOut size={18} className="text-danger" />
          <span className="flex-1 text-left text-sm font-medium text-red-200">Log out (clears this device)</span>
        </button>

        <div className="flex items-start gap-2.5 rounded-2xl bg-white/3 border border-line px-4 py-3.5">
          <Info size={15} className="text-mut shrink-0 mt-0.5" />
          <p className="text-[11px] text-faint leading-relaxed">
            Cipher 1.0 · End-to-end encrypted with ECDH P-256 + AES-256-GCM. Keys never leave your
            device. The server stores and relays only ciphertext.
          </p>
        </div>
      </div>
    </Sheet>
  );
}
