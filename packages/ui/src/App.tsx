import { useState } from 'react';
import BenchmarkAuthor from './components/BenchmarkAuthor';
import Leaderboard from './components/Leaderboard';

type View = 'author' | 'leaderboard';

export default function App() {
  const [view, setView] = useState<View>('author');

  return (
    <main style={{ maxWidth: 960, margin: '0 auto', padding: '1rem' }}>
      <header>
        <h1>Custom Benchmark Eval</h1>
        <nav style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
          <button
            type="button"
            aria-pressed={view === 'author'}
            onClick={() => setView('author')}
          >
            Author Benchmark
          </button>
          <button
            type="button"
            aria-pressed={view === 'leaderboard'}
            onClick={() => setView('leaderboard')}
          >
            Leaderboard
          </button>
        </nav>
      </header>

      {view === 'author' ? <BenchmarkAuthor /> : <Leaderboard />}
    </main>
  );
}
