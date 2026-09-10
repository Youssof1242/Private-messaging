import { useEffect, useState } from 'react';
import { engine, useEngine } from './lib/useEngine';
import { ToastHost } from './components/ui';
import AuthScreen from './screens/AuthScreen';
import UnlockScreen from './screens/UnlockScreen';
import HomeScreen from './screens/HomeScreen';
import ChatScreen from './screens/ChatScreen';
import Onboarding from './screens/Onboarding';
import { store } from './lib/storage';

export default function App() {
  const state = useEngine();
  const [showOnboarding, setShowOnboarding] = useState(false);

  useEffect(() => {
    void engine.init();
  }, []);

  useEffect(() => {
    if (state.status === 'ready') {
      setShowOnboarding(!store.getOnboarded());
    }
  }, [state.status]);

  const view =
    state.status === 'unauthenticated' ? (
      <AuthScreen />
    ) : state.status === 'locked' ? (
      <UnlockScreen />
    ) : state.activePeerId && state.conversations[state.activePeerId] ? (
      <ChatScreen key={state.activePeerId} peerId={state.activePeerId} />
    ) : (
      <HomeScreen />
    );

  return (
    <div className="min-h-dvh bg-bg text-ink sm:max-w-md sm:mx-auto sm:border-x sm:border-line relative">
      {view}
      {showOnboarding && state.status === 'ready' && (
        <div className="fixed inset-0 z-40 bg-bg overflow-y-auto">
          <Onboarding onDone={() => setShowOnboarding(false)} />
        </div>
      )}
      <ToastHost toasts={state.toasts} />
    </div>
  );
}
