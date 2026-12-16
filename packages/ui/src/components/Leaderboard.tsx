import { useQuery } from '@tanstack/react-query';
import { apiGet, type LeaderboardEntry } from '../api/client';

export default function Leaderboard() {
  const { data, isLoading, isError, error } = useQuery<LeaderboardEntry[], Error>({
    queryKey: ['leaderboard'],
    queryFn: () => apiGet<LeaderboardEntry[]>('/leaderboard'),
  });

  return (
    <section aria-labelledby="leaderboard-heading">
      <h2 id="leaderboard-heading">Leaderboard</h2>

      {isLoading && <p role="status">Loading leaderboard...</p>}

      {isError && <p role="alert">Failed to load leaderboard: {error?.message}</p>}

      {!isLoading && !isError && (data?.length ?? 0) === 0 && (
        <p role="status">No runs yet — author and run a benchmark</p>
      )}

      {!isLoading && !isError && (data?.length ?? 0) > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Benchmark</th>
              <th scope="col">Accuracy</th>
              <th scope="col">Tokens</th>
              <th scope="col">Cost</th>
              <th scope="col">Time</th>
              <th scope="col">Timestamp</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((entry) => (
              <tr key={`${entry.model_name}-${entry.benchmark_name}-${entry.timestamp}`}>
                <td>{entry.model_name}</td>
                <td>{entry.benchmark_name}</td>
                <td>{entry.metrics.accuracy}</td>
                <td>{entry.metrics.tokens ?? 'N/A'}</td>
                <td>{entry.metrics.cost ?? 'N/A'}</td>
                <td>{entry.metrics.time}</td>
                <td>{entry.timestamp}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
