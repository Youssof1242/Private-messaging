import { useEffect, useState } from 'react';
import { Bot, CheckCheck, Flame, Lock, Sparkles } from 'lucide-react';
import { engine, useEngine } from '../lib/useEngine';
import { store } from '../lib/storage';

export default function Onboarding({ onDone }: { onDone: () => void }) {
  const state = useEngine();
  const [addingNova, setAddingNova] = useState(false);

  useEffect(() => {
    store.setOnboarded();
  }, []);

  const addNova = async () => {
    setAddingNova(true);
    try {
      const { results } = await engine.searchUsers('nova');
      const nova = results.find((r) => r.username.toLowerCase() === 'nova');
      if (nova) {
        await engine.addContact(nova.id, nova.username, nova.color);
        engine.openConversation(nova.id);
      }
    } finally {
      setAddingNova(false);
      onDone();
    }
  };

  const features = [
    {
      icon: <Lock size={20} className="text-brand2" />,
      title: 'End-to-end encrypted',
      text: 'Keys stay on your device. Handshakes are signed, messages are AES-256-GCM sealed.',
    },
    {
      icon: <CheckCheck size={20} className="text-ok" />,
      title: 'Delivered & read',
      text: 'Real-time delivery with receipts, typing indicators and online presence.',
    },
    {
      icon: <Flame size={20} className="text-orange-400" />,
      title: 'Disappearing messages',
      text: 'Set messages to self-destruct per conversation — on both devices and the server.',
    },
  ];

  return (
    <div className="min-h-dvh bg-bg flex flex-col safe-top">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-96 rounded-full bg-brand/20 blur-[120px]" />
      </div>
      <div className="relative flex-1 flex flex-col max-w-sm w-full mx-auto px-6 py-10">
        <div className="flex items-center gap-2 text-brand2 mb-8 anim-fade-up">
          <Sparkles size={16} />
          <span className="text-xs font-semibold uppercase tracking-[0.14em]">Welcome to Cipher</span>
        </div>
        <h1 className="text-[26px] font-bold leading-tight text-ink anim-fade-up" style={{ animationDelay: '50ms' }}>
          Hello, {state.profile?.username} 👋
        </h1>
        <p className="text-mut text-sm mt-2 anim-fade-up" style={{ animationDelay: '90ms' }}>
          Your account is ready and your identity key is safe on this device.
        </p>

        <div className="space-y-3.5 mt-8">
          {features.map((f, i) => (
            <div
              key={f.title}
              className="flex gap-4 rounded-3xl bg-card/70 border border-line p-4.5 anim-fade-up"
              style={{ animationDelay: `${130 + i * 60}ms`, padding: 18 }}
            >
              <div className="w-10 h-10 rounded-2xl bg-white/5 border border-line flex items-center justify-center shrink-0">
                {f.icon}
              </div>
              <div>
                <p className="text-[15px] font-semibold text-ink">{f.title}</p>
                <p className="text-[13px] text-mut mt-0.5 leading-relaxed">{f.text}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="flex-1" />

        <button
          onClick={addNova}
          disabled={addingNova}
          className="w-full brand-gradient rounded-2xl text-white font-semibold flex items-center justify-center gap-2 hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-60 anim-fade-up"
          style={{ height: 54, animationDelay: '380ms' }}
        >
          <Bot size={18} />
          {addingNova ? 'Connecting…' : 'Chat with Nova (demo bot)'}
        </button>
        <button
          onClick={onDone}
          className="w-full mt-3 text-mut hover:text-ink text-sm font-medium transition-colors py-2 anim-fade-up"
          style={{ animationDelay: '420ms' }}
        >
          Skip for now
        </button>
      </div>
    </div>
  );
}
