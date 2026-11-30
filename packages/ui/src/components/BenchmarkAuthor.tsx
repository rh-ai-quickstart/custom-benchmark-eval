import { useState, type FormEvent } from 'react';
import { apiPost } from '../api/client';

// Stub: authoring experience for a custom benchmark. No domain logic here —
// a later implementation phase wires real validation and submission handling.
export default function BenchmarkAuthor() {
  const [definition, setDefinition] = useState('');
  const [status, setStatus] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus('submitting');
    try {
      await apiPost('/benchmarks', { definition });
      setStatus('done');
    } catch {
      setStatus('error');
    }
  }

  return (
    <section aria-labelledby="author-heading">
      <h2 id="author-heading">Author your own benchmark</h2>
      <form onSubmit={handleSubmit}>
        <label htmlFor="benchmark-definition">Benchmark definition</label>
        <textarea
          id="benchmark-definition"
          name="definition"
          rows={10}
          value={definition}
          onChange={(event) => setDefinition(event.target.value)}
          placeholder="Describe your benchmark..."
          style={{ display: 'block', width: '100%', marginBottom: '0.5rem' }}
        />
        <button type="submit" disabled={status === 'submitting'}>
          {status === 'submitting' ? 'Submitting...' : 'Submit benchmark'}
        </button>
      </form>
      {status === 'done' && <p role="status">Benchmark submitted.</p>}
      {status === 'error' && <p role="alert">Something went wrong.</p>}
    </section>
  );
}
