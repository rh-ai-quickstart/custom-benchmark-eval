import { useQuery } from '@tanstack/react-query';
import { apiGet } from '../api/client';

interface LeaderboardEntry {
  id: string;
  model: string;
  score: number;
}

// Stub: leaderboard view. Fetch wiring is in place but the backend contract
// and rendering are intentionally minimal pending the implementation phase.
export default function Leaderboard() {
  const { data, isLoading } = useQuery<LeaderboardEntry[]>({
    queryKey: ['leaderboard'],
    queryFn: () => apiGet<LeaderboardEntry[]>('/leaderboard'),
  });

  const entries = data ?? [];

  return (
    <section aria-labelledby="leaderboard-heading">
      <h2 id="leaderboard-heading">Leaderboard</h2>
      {isLoading ? (
        <p>Loading...</p>
      ) : entries.length === 0 ? (
        <p role="status">No results yet. Author and run a benchmark to populate the leaderboard.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Score</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td>{entry.model}</td>
                <td>{entry.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
