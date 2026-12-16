import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve([]),
        text: () => Promise.resolve('[]'),
      } as Response),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('App', () => {
  it('renders the heading', () => {
    renderApp();
    expect(
      screen.getByRole('heading', { name: /custom benchmark eval/i }),
    ).toBeInTheDocument();
  });

  it('shows the leaderboard empty state when there are no runs', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /^leaderboard$/i }));
    expect(
      await screen.findByText(/no runs yet/i),
    ).toBeInTheDocument();
  });

  it('renders unavailable metrics as N/A and genuine zero as 0', async () => {
    const rows = [
      {
        model_name: 'model-missing',
        benchmark_name: 'bench-missing',
        metrics: { accuracy: 1, tokens: null, cost: null, time: 0.5 },
        timestamp: '2026-01-01T00:00:00',
      },
      {
        model_name: 'model-zero',
        benchmark_name: 'bench-zero',
        metrics: { accuracy: 0.5, tokens: 0, cost: 0, time: 0.1 },
        timestamp: '2026-01-01T00:00:01',
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: () => Promise.resolve(rows),
          text: () => Promise.resolve(JSON.stringify(rows)),
        } as Response),
      ),
    );

    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /^leaderboard$/i }));

    expect(await screen.findByText('model-missing')).toBeInTheDocument();
    // Null tokens and null cost on the missing-usage row render as N/A (2 cells).
    expect(screen.getAllByText('N/A')).toHaveLength(2);
    // The genuine-zero row renders numeric 0 for tokens and cost (not N/A).
    expect(screen.getAllByText('0')).toHaveLength(2);
  });
});
