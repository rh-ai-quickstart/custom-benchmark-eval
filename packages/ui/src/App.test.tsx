import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';

function renderApp() {
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
}

describe('App', () => {
  it('renders the heading and nav toggles', () => {
    renderApp();
    expect(screen.getByRole('heading', { name: /custom benchmark eval/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /author benchmark/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /leaderboard/i })).toBeInTheDocument();
  });

  it('shows the benchmark author view by default', () => {
    renderApp();
    expect(screen.getByRole('heading', { name: /author your own benchmark/i })).toBeInTheDocument();
  });
});
