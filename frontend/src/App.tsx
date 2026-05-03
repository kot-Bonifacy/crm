import { useEffect, useState } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/stronka/api';

type HealthResponse = {
  ok: boolean;
  service: string;
  version: string;
  timestamp: string;
};

type HealthState =
  | { status: 'loading' }
  | { status: 'ok'; data: HealthResponse }
  | { status: 'error'; message: string };

function App() {
  const [health, setHealth] = useState<HealthState>({ status: 'loading' });

  useEffect(() => {
    fetch(`${API_BASE}/health`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as HealthResponse;
      })
      .then((data) => setHealth({ status: 'ok', data }))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'Nieznany blad';
        setHealth({ status: 'error', message });
      });
  }, []);

  return (
    <main
      style={{
        fontFamily: 'system-ui, sans-serif',
        maxWidth: 720,
        margin: '4rem auto',
        padding: '0 1rem',
        lineHeight: 1.5,
      }}
    >
      <h1>Hello World — CRM Studio Piekosci</h1>
      <p>Faza 0 — bootstrap projektu.</p>

      <section style={{ marginTop: '2rem' }}>
        <h2>Status backendu</h2>
        {health.status === 'loading' && <p>Sprawdzam...</p>}
        {health.status === 'error' && (
          <p style={{ color: 'crimson' }}>
            Blad polaczenia z API: <code>{health.message}</code>
          </p>
        )}
        {health.status === 'ok' && (
          <pre
            style={{
              background: '#f4f4f5',
              padding: '1rem',
              borderRadius: 8,
              overflow: 'auto',
            }}
          >
            {JSON.stringify(health.data, null, 2)}
          </pre>
        )}
      </section>
    </main>
  );
}

export default App;
