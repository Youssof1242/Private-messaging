import { useSyncExternalStore } from 'react';
import { MessengerEngine } from './engine';

export const engine = new MessengerEngine();

export function useEngine() {
  const state = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  return state;
}

export function useActiveConversation() {
  const state = useEngine();
  return state.activePeerId ? state.conversations[state.activePeerId] : null;
}
