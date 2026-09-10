import { useState } from 'react';
import { Lock, MessageCircle, Plus, ShieldCheck, SlidersHorizontal, Users, WifiOff } from 'lucide-react';
import { engine, useEngine } from '../lib/useEngine';
import { Avatar, EmptyState, Ticks } from '../components/ui';
import AddContactSheet from './AddContactSheet';
import SettingsSheet from './SettingsSheet';
import { cn } from '../lib/cn';

function formatTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay)
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function previewText(row: ReturnType<typeof engine.getChatRows>[number], myId: string | undefined) {
  const m = row.lastMessage;
  if (!m) return row.invite ? 'Wants to start a secure chat' : row.handshaking ? 'Securing channel…' : 'No messages yet';
  if (m.status === 'failed') return '⚠ Not sent — tap to retry';
  if (!m.decrypted) return '🔒 Encrypted message';
  const mine = m.senderId === myId;
  return `${mine ? 'You: ' : ''}${m.text}`;
}

export default function HomeScreen() {
  const state = useEngine();
  const [showAdd, setShowAdd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const rows = engine.getChatRows();
  const me = state.profile;

  const statusLabel = state.connected ? 'Online' : 'Reconnecting…';

  return (
    <div className="min-h-dvh bg-bg flex flex-col safe-top">
      {/* Header */}
      <header className="px-5 pt-4 pb-3 shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl brand-gradient flex items-center justify-center shadow-lg shadow-brand/25">
              <MessageCircle className="w-4.5 h-4.5 text-white" size={18} strokeWidth={2.2} />
            </div>
            <div>
              <h1 className="text-[17px] font-bold tracking-tight brand-text leading-none">Cipher</h1>
              <div className="flex items-center gap-1.5 mt-1">
                <span
                  className={cn(
                    'w-1.5 h-1.5 rounded-full',
                    state.connected ? 'bg-ok glow' : 'bg-amber-400 animate-pulse'
                  )}
                />
                <span className="text-[11px] text-mut font-medium">{statusLabel}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => engine.lock()}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-mut hover:text-ink hover:bg-white/5 transition-colors"
              aria-label="Lock app"
            >
              <Lock size={19} />
            </button>
            <button
              onClick={() => setShowSettings(true)}
              className="w-10 h-10 rounded-xl flex items-center justify-center text-mut hover:text-ink hover:bg-white/5 transition-colors"
              aria-label="Settings"
            >
              <SlidersHorizontal size={19} />
            </button>
          </div>
        </div>
      </header>

      {/* Connection banner */}
      {!state.connected && (
        <div className="mx-5 mb-2 rounded-2xl bg-amber-400/8 border border-amber-400/20 px-4 py-2.5 flex items-center gap-2 text-[13px] text-amber-200">
          <WifiOff size={15} className="shrink-0" />
          Offline — messages will send when you reconnect.
        </div>
      )}

      {/* Chats */}
      <main className="flex-1 overflow-y-auto px-4 pb-28">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Users size={26} />}
            title="No chats yet"
            subtitle="Find people by username or phone and start your first secure conversation."
            action={
              <button
                onClick={() => setShowAdd(true)}
                className="brand-gradient rounded-2xl px-5 py-3 text-sm font-semibold text-white flex items-center gap-2 shadow-lg shadow-brand/25 hover:brightness-110 transition-all"
              >
                <Plus size={16} /> Add a contact
              </button>
            }
          />
        ) : (
          <div className="space-y-1.5">
            {rows.map((row) => {
              const typing = state.typing[row.peerId];
              return (
                <button
                  key={row.peerId}
                  onClick={() => engine.openConversation(row.peerId)}
                  className="w-full flex items-center gap-3.5 rounded-3xl px-3 py-3 hover:bg-white/4 active:bg-white/6 transition-colors text-left"
                >
                  <Avatar
                    name={row.username}
                    color={row.color}
                    size={50}
                    online={row.online}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-[15px] text-ink truncate">
                        {row.username}
                      </span>
                      {row.verified && <ShieldCheck size={14} className="text-emerald-300 shrink-0" />}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                      {row.lastMessage && row.lastMessage.senderId === me?.id && (
                        <span className={cn('shrink-0', row.lastMessage.status === 'read' ? 'text-cyan-300' : 'text-mut')}>
                          <Ticks status={row.lastMessage.status} />
                        </span>
                      )}
                      {typing ? (
                        <span className="text-[13px] text-brand2 font-medium">typing…</span>
                      ) : (
                        <span
                          className={cn(
                            'text-[13px] truncate',
                            row.unread > 0 ? 'text-ink font-medium' : 'text-mut'
                          )}
                        >
                          {previewText(row, me?.id)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <span className="text-[11px] text-faint font-medium">
                      {row.lastMessage ? formatTime(row.lastMessage.createdAt) : ''}
                    </span>
                    {row.unread > 0 ? (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full brand-gradient text-white text-[11px] font-bold flex items-center justify-center shadow">
                        {row.unread > 99 ? '99+' : row.unread}
                      </span>
                    ) : row.invite ? (
                      <span className="text-[10px] text-brand2 font-semibold uppercase tracking-wide">Invite</span>
                    ) : (
                      <span className="h-5" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>

      {/* FAB */}
      <div className="fixed bottom-0 inset-x-0 pointer-events-none flex justify-end pr-5 safe-bottom pb-5">
        <button
          onClick={() => setShowAdd(true)}
          className="pointer-events-auto w-14 h-14 rounded-2xl brand-gradient flex items-center justify-center text-white shadow-xl shadow-brand/35 hover:brightness-110 active:scale-95 transition-all"
          aria-label="Add contact"
        >
          <Plus size={24} strokeWidth={2.4} />
        </button>
      </div>

      <AddContactSheet open={showAdd} onClose={() => setShowAdd(false)} />
      <SettingsSheet open={showSettings} onClose={() => setShowSettings(false)} />
    </div>
  );
}
