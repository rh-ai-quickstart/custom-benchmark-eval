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
});
