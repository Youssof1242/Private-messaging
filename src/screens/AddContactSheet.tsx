import { useEffect, useState } from 'react';
import { Phone, Search, UserPlus, UserRound } from 'lucide-react';
import { engine } from '../lib/useEngine';
import { Avatar, Sheet, Spinner } from '../components/ui';

type Result = { id: string; username: string; phone: string | null; color: string };

export default function AddContactSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      setSearched(false);
      return;
    }
    setSearched(false);
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!q || !open) {
      setResults([]);
      setSearched(false);
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const { results } = await engine.searchUsers(q);
        if (alive) {
          setResults(results);
          setSearched(true);
        }
      } catch {
        if (alive) setResults([]);
      } finally {
        if (alive) setSearching(false);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, open]);

  const add = async (r: Result) => {
    setAdding(r.id);
    try {
      await engine.addContact(r.id, r.username, r.color);
      engine.openConversation(r.id);
      onClose();
    } catch (err) {
      engine.notify('error', 'Could not add contact.');
    } finally {
      setAdding(null);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="New conversation">
      <div className="flex items-center gap-3 rounded-2xl bg-card border border-line px-4 mb-4 focus-within:border-brand/60 transition-colors" style={{ height: 48 }}>
        <Search size={17} className="text-mut shrink-0" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Username or phone number"
          autoFocus
          className="flex-1 bg-transparent outline-none text-[15px] text-ink placeholder:text-faint min-w-0"
        />
        {searching && <Spinner size={15} />}
      </div>

      <p className="text-xs text-faint mb-2 font-medium">
        Tip: try <button className="text-brand2 font-semibold" onClick={() => setQuery('nova')}>nova</button> — the built-in demo bot replies instantly.
      </p>

      {searched && results.length === 0 && (
        <div className="text-center py-10">
          <UserRound size={26} className="text-faint mx-auto mb-3" />
          <p className="text-sm text-mut">No one found for “{query.trim()}”.</p>
          <p className="text-xs text-faint mt-1">Check the username or phone number.</p>
        </div>
      )}

      <div className="space-y-1.5">
        {results.map((r) => (
          <div
            key={r.id}
            className="flex items-center gap-3 rounded-2xl bg-card/60 border border-line px-3 py-3"
          >
            <Avatar name={r.username} color={r.color} size={42} />
            <div className="flex-1 min-w-0">
              <p className="text-[15px] font-semibold text-ink truncate">{r.username}</p>
              <p className="text-xs text-mut flex items-center gap-1 mt-0.5">
                <Phone size={11} />
                {r.phone ?? '•••• ••••••'}
              </p>
            </div>
            <button
              onClick={() => add(r)}
              disabled={adding === r.id}
              className="h-9 px-3.5 rounded-xl bg-white/8 border border-line2 text-sm font-semibold text-ink flex items-center gap-1.5 hover:bg-white/12 active:scale-95 transition-all disabled:opacity-50"
            >
              {adding === r.id ? <Spinner size={14} /> : <UserPlus size={15} />}
              Add
            </button>
          </div>
        ))}
      </div>
    </Sheet>
  );
}
