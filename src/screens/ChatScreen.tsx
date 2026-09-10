import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Flame,
  Handshake,
  KeyRound,
  Lock,
  MoreVertical,
  SendHorizonal,
  ShieldCheck,
  Timer,
  UserX,
} from 'lucide-react';
import { engine, useEngine } from '../lib/useEngine';
import { Avatar, Sheet, Spinner, Ticks } from '../components/ui';
import VerifySheet from './VerifySheet';
import { cn } from '../lib/cn';
import type { ChatMessage } from '../lib/types';

const TTL_OPTIONS = [
  { label: 'Off', value: 0 },
  { label: '30 seconds', value: 30 },
  { label: '5 minutes', value: 300 },
  { label: '1 hour', value: 3600 },
  { label: '24 hours', value: 86400 },
];

function dayLabel(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function timeLabel(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function Bubble({
  message,
  mine,
  peerUsername,
  onRetry,
}: {
  message: ChatMessage;
  mine: boolean;
  peerUsername: string;
  onRetry: () => void;
}) {
  const failed = message.status === 'failed';
  return (
    <div className={cn('flex w-full anim-bubble', mine ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[78%] rounded-3xl px-4 py-2.5 relative shadow-md',
          mine
            ? 'brand-gradient text-white rounded-br-lg'
            : 'bg-card text-ink border border-line rounded-bl-lg'
        )}
      >
        {!message.decrypted ? (
          <p className="text-sm text-mut italic flex items-center gap-1.5">
            <Lock size={12} /> This message can&apos;t be decrypted
          </p>
        ) : (
          <p className="text-[15px] leading-relaxed break-words whitespace-pre-wrap">{message.text}</p>
        )}
        <div
          className={cn(
            'flex items-center gap-1.5 mt-1',
            mine ? 'justify-end text-white/70' : 'justify-start text-faint'
          )}
        >
          {message.ephemeral && <Flame size={11} className="opacity-80" />}
          <span className="text-[10px] font-medium">{timeLabel(message.sentAt || message.createdAt)}</span>
          {mine && <Ticks status={message.status} />}
        </div>
        {failed && mine && (
          <button
            onClick={onRetry}
            className="absolute -top-3 -right-1 rounded-full bg-danger text-white text-[10px] font-bold px-2 py-0.5 shadow"
          >
            Tap to retry
          </button>
        )}
      </div>
    </div>
  );
}

function DateSep({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-1.5">
      <span className="text-[11px] font-medium text-faint bg-bg/70 px-3 py-1 rounded-full border border-line">
        {label}
      </span>
    </div>
  );
}

export default function ChatScreen({ peerId }: { peerId: string }) {
  const state = useEngine();
  const conv = state.conversations[peerId];
  const me = state.profile;
  const [text, setText] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const typing = !!state.typing[peerId];

  const grouped = useMemo(() => {
    if (!conv) return [];
    const out: { day: string; messages: ChatMessage[] }[] = [];
    let current: string | null = null;
    for (const m of conv.messages) {
      const day = dayLabel(m.createdAt);
      if (day !== current) {
        out.push({ day, messages: [] });
        current = day;
      }
      out[out.length - 1].messages.push(m);
    }
    return out;
  }, [conv]);

  // Auto-scroll on new messages.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [conv?.messages.length, typing]);

  useEffect(() => {
    if (!conv) return;
    engine.markRead(peerId);
    const onVis = () => {
      if (document.visibilityState === 'visible') engine.markRead(peerId);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
  }, [peerId, conv?.sessionEstablished]);

  if (!conv) return null;

  const send = () => {
    const value = text.trim();
    if (!value) return;
    setText('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    void engine.sendMessage(peerId, value);
  };

  const subline = typing
    ? 'typing…'
    : conv.handshaking
      ? 'establishing encryption…'
      : conv.online
        ? 'online'
        : conv.lastSeen
          ? `last seen ${timeLabel(conv.lastSeen)}`
          : 'offline';

  const ttlLabel = conv.ttl > 0 ? TTL_OPTIONS.find((o) => o.value === conv.ttl)?.label ?? `${conv.ttl}s` : null;
  const isContact = state.contacts.some((c) => c.id === peerId);

  return (
    <div className="min-h-dvh bg-bg flex flex-col safe-top">
      {/* Header */}
      <header className="px-3 pt-2 pb-2 shrink-0 border-b border-line bg-bg/85 backdrop-blur-xl sticky top-0 z-30">
        <div className="flex items-center gap-1">
          <button
            onClick={() => engine.closeConversation()}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-mut hover:text-ink hover:bg-white/5 transition-colors"
            aria-label="Back"
          >
            <ArrowLeft size={20} />
          </button>
          <button className="flex items-center gap-3 flex-1 min-w-0 text-left" onClick={() => setMenuOpen(true)}>
            <Avatar name={conv.peerUsername} color={conv.peerColor} size={38} online={conv.online} />
            <div className="min-w-0">
              <div className="flex items-center">
                <span className="font-semibold text-[15px] text-ink truncate">{conv.peerUsername}</span>
                {conv.verified && <ShieldCheck size={14} className="text-emerald-300 ml-1.5 shrink-0" />}
              </div>
              <div className="flex items-center gap-1.5">
                {conv.sessionEstablished && (
                  <Lock size={10} className="text-brand2 shrink-0" />
                )}
                <span
                  className={cn(
                    'text-[11px] truncate font-medium',
                    typing ? 'text-brand2' : conv.handshaking ? 'text-amber-300' : 'text-mut'
                  )}
                >
                  {subline}
                </span>
              </div>
            </div>
          </button>
          <button
            onClick={() => setMenuOpen(true)}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-mut hover:text-ink hover:bg-white/5 transition-colors"
            aria-label="Conversation options"
          >
            <MoreVertical size={20} />
          </button>
        </div>
      </header>

      {/* Messages */}
      <main
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-4 space-y-2 bg-[radial-gradient(120%_60%_at_50%_0%,rgba(124,108,255,0.07),transparent_60%)]"
      >
        {/* Handshake status card */}
        {conv.handshaking && !conv.sessionKey && (
          <div className="rounded-3xl bg-card border border-line p-4 mb-3 anim-fade-in">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-2xl bg-brand/15 flex items-center justify-center shrink-0">
                <Spinner size={16} className="border-brand2/40 border-t-brand2" />
              </div>
              <div>
                <p className="text-sm font-semibold text-ink">Establishing secure channel…</p>
                <p className="text-xs text-mut mt-0.5">
                  Exchanging signed keys with {conv.peerUsername}. Messages will send automatically.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Invite card (manual accept mode) */}
        {conv.invite && (
          <div className="rounded-3xl bg-card border border-brand/30 p-4 mb-3 anim-pop">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-9 h-9 rounded-2xl bg-brand/15 flex items-center justify-center shrink-0">
                <Handshake size={17} className="text-brand2" />
              </div>
              <div>
                <p className="text-sm font-semibold text-ink">Secure chat request</p>
                <p className="text-xs text-mut mt-0.5">{conv.peerUsername} wants to talk privately.</p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => void engine.acceptInvite(conv.invite!)}
                className="flex-1 brand-gradient rounded-xl py-2.5 text-sm font-semibold text-white hover:brightness-110 transition-all"
              >
                Accept
              </button>
              <button
                onClick={() => void engine.declineInvite(peerId)}
                className="flex-1 rounded-xl py-2.5 text-sm font-semibold text-mut bg-white/5 border border-line hover:bg-white/10 transition-colors"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {conv.sessionEstablished && grouped.length === 0 && (
          <div className="flex flex-col items-center text-center pt-16 pb-8 anim-fade-in">
            <div className="w-16 h-16 rounded-[22px] bg-card border border-line flex items-center justify-center mb-4">
              <KeyRound size={24} className="text-brand2" />
            </div>
            <p className="text-[15px] font-semibold text-ink">Encrypted channel open</p>
            <p className="text-xs text-mut mt-1.5 max-w-[240px] leading-relaxed">
              Messages to {conv.peerUsername} are sealed with AES-256-GCM. Tap the menu to verify
              your safety number.
            </p>
            <button
              onClick={() => setVerifyOpen(true)}
              className="mt-4 text-[13px] font-semibold text-brand2 flex items-center gap-1.5 hover:opacity-80 transition-opacity"
            >
              <ShieldCheck size={15} /> Verify identity
            </button>
          </div>
        )}

        {grouped.map((group) => (
          <div key={group.day} className="space-y-2">
            <DateSep label={group.day} />
            {group.messages.map((m) => (
              <Bubble
                key={m.id}
                message={m}
                mine={m.senderId === me?.id}
                peerUsername={conv.peerUsername}
                onRetry={() => void engine.retrySend(peerId, m.id)}
              />
            ))}
          </div>
        ))}

        {typing && (
          <div className="flex justify-start anim-fade-in">
            <div className="rounded-3xl rounded-bl-lg bg-card border border-line px-4 py-3 flex items-center gap-1">
              <span className="typing-dot w-1.5 h-1.5 rounded-full bg-mut" />
              <span className="typing-dot w-1.5 h-1.5 rounded-full bg-mut" />
              <span className="typing-dot w-1.5 h-1.5 rounded-full bg-mut" />
            </div>
          </div>
        )}
        <div className="h-1" />
      </main>

      {/* Composer */}
      <div className="shrink-0 px-3 pb-3 pt-2 border-t border-line bg-bg/85 backdrop-blur-xl safe-bottom">
        {ttlLabel && (
          <div className="flex justify-center pb-2">
            <button
              onClick={() => setMenuOpen(true)}
              className="flex items-center gap-1.5 text-[11px] font-semibold text-orange-300 bg-orange-400/8 border border-orange-400/20 rounded-full px-3 py-1"
            >
              <Flame size={12} /> Disappearing: {ttlLabel}
            </button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          className="flex items-end gap-2"
        >
          <div className="flex-1 bg-card border border-line rounded-3xl overflow-hidden focus-within:border-brand/50 transition-colors">
            <textarea
              ref={textareaRef}
              value={text}
              rows={1}
              onChange={(e) => {
                setText(e.target.value);
                const el = e.target;
                el.style.height = 'auto';
                el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
                if (e.target.value.length > 0) engine.sendTyping(peerId, true);
              }}
              onBlur={() => engine.sendTyping(peerId, false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={state.connected ? 'Message…' : 'Connecting…'}
              className="w-full bg-transparent text-ink placeholder:text-faint px-4 py-3 outline-none resize-none text-[15px] max-h-[120px] leading-snug"
              style={{ minHeight: 46 }}
            />
          </div>
          <button
            type="submit"
            disabled={!text.trim()}
            className={cn(
              'w-[46px] h-[46px] rounded-full flex items-center justify-center transition-all shrink-0',
              text.trim()
                ? 'brand-gradient text-white shadow-lg shadow-brand/30 hover:brightness-110 active:scale-90'
                : 'bg-card border border-line text-faint'
            )}
            aria-label="Send"
          >
            <SendHorizonal size={19} className="ml-0.5" />
          </button>
        </form>
      </div>

      {/* Menu sheet */}
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={conv.peerUsername}>
        <div className="space-y-1.5">
          <button
            onClick={() => {
              setMenuOpen(false);
              setVerifyOpen(true);
            }}
            className="w-full flex items-center gap-3 rounded-2xl bg-card/60 border border-line px-4 py-3.5 hover:bg-white/5 transition-colors text-left"
          >
            <ShieldCheck size={18} className="text-emerald-300" />
            <span className="flex-1 text-sm font-medium text-ink">Verify identity &amp; safety number</span>
          </button>

          <div className="rounded-2xl bg-card/60 border border-line px-4 py-3.5">
            <div className="flex items-center gap-3">
              <Timer size={18} className="text-orange-300 shrink-0" />
              <span className="flex-1 text-sm font-medium text-ink">Disappearing messages</span>
            </div>
            <div className="flex flex-wrap gap-1.5 mt-3">
              {TTL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => engine.setTtl(peerId, opt.value)}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors',
                    conv.ttl === opt.value
                      ? 'bg-brand/20 border-brand/50 text-brand2'
                      : 'bg-white/4 border-line text-mut hover:text-ink'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-faint mt-2.5 leading-relaxed">
              When enabled, messages self-destruct on both devices and the server after the timer.
            </p>
          </div>

          {isContact && (
            <button
              onClick={() => {
                void engine.removeContact(peerId);
                setMenuOpen(false);
              }}
              className="w-full flex items-center gap-3 rounded-2xl bg-card/60 border border-line px-4 py-3.5 hover:bg-white/5 transition-colors text-left"
            >
              <UserX size={18} className="text-mut" />
              <span className="flex-1 text-sm font-medium text-ink">Remove from contacts</span>
            </button>
          )}

          <button
            onClick={() => {
              void engine.resetSession(peerId, false);
              setMenuOpen(false);
            }}
            className="w-full flex items-center gap-3 rounded-2xl bg-card/60 border border-line px-4 py-3.5 hover:bg-white/5 transition-colors text-left"
          >
            <KeyRound size={18} className="text-amber-300" />
            <span className="flex-1 text-sm font-medium text-ink">Reset encryption keys</span>
          </button>
        </div>
      </Sheet>

      <VerifySheet open={verifyOpen} onClose={() => setVerifyOpen(false)} peerId={peerId} />
    </div>
  );
}
