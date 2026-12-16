import { useState } from 'react';
import BenchmarkAuthor from './components/BenchmarkAuthor';
import Leaderboard from './components/Leaderboard';

type View = 'author' | 'leaderboard';

export default function App() {
  const [view, setView] = useState<View>('author');

  return (
    <main className="app">
      <header className="app-header">
        <h1>Custom Benchmark Eval</h1>
        <p className="app-tagline">
          Create a benchmark, evaluate a model, and compare results in plain language.
        </p>
        <nav className="app-nav" aria-label="Main">
          <button
            type="button"
            className="nav-button"
            aria-pressed={view === 'author'}
            onClick={() => setView('author')}
          >
            Author Benchmark
          </button>
          <button
            type="button"
            className="nav-button"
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
