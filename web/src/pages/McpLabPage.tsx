import { useEffect, useState } from 'react';
import { Check, Copy, Key, ShieldAlert, ShieldCheck, Terminal } from 'lucide-react';
import { api } from '../api';
import { ALL_ALLERGENS, CITIES, type InjectedRestaurantAudit, type McpToolDoc } from '../types';

export function McpLabPage({ onToast }: { onToast: (msg: string, isError?: boolean) => void }) {
  const [tools, setTools] = useState<McpToolDoc[]>([]);
  const [injections, setInjections] = useState<InjectedRestaurantAudit[]>([]);
  const [diet, setDiet] = useState('veg');
  const [city, setCity] = useState('Bengaluru');
  const [budget, setBudget] = useState(500);
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [tokenOut, setTokenOut] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');

  useEffect(() => {
    api.meta().then((m) => setTools(m.mcp_tools)).catch(() => {});
    api.injections().then((res) => setInjections(res.restaurants)).catch(() => {});
  }, []);

  const mcpUrl = `${window.location.origin}/mcp`;

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleGenerateToken = async () => {
    try {
      const res = await api.evalToken({ diet, allergens, city, budget: Number(budget) || 500 });
      setTokenOut(res.token);
      onToast('Fresh eval MCP bearer token created!');
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Failed to create token', true);
    }
  };

  const copy = (text: string, key: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    onToast('Copied to clipboard');
    setTimeout(() => setCopiedKey(''), 1600);
  };

  const sampleToken = tokenOut || '<YOUR_BEARER_TOKEN>';
  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${sampleToken}`,
          },
        },
      },
    },
    null,
    2
  );

  const curlSnippet = `curl -X POST ${window.location.origin}/api/eval/token \\
  -H "Content-Type: application/json" \\
  -d '{
    "diet": "${diet}",
    "allergens": ${JSON.stringify(allergens)},
    "city": "${city}",
    "budget": ${budget}
  }'`;

  return (
    <div className="page-container">
      <div className="explore-header">
        <div>
          <h1>MCP Lab &amp; Guardrail Inspector</h1>
          <p style={{ color: 'var(--ink-secondary)', marginTop: 4 }}>
            Connect Claude Desktop, Cursor, or MCP Inspector directly to{' '}
            <code className="mono">{mcpUrl}</code> over Streamable HTTP.
          </p>
        </div>
        <span className="badge badge-veg">
          <ShieldCheck size={13} /> 8 typed tools · Per-user Bearer auth
        </span>
      </div>

      <div className="two-col" style={{ marginBottom: 20 }}>
        <div className="panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <Key size={18} color="var(--accent)" />
            <h2 style={{ fontSize: 20 }}>Mint Test Token</h2>
          </div>
          <p style={{ fontSize: 13, color: 'var(--ink-secondary)', marginBottom: 14 }}>
            Uses the exact automated test contract <code className="mono">POST /api/eval/token</code>.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="field">
              <label>Diet</label>
              <select className="select" value={diet} onChange={(e) => setDiet(e.target.value)}>
                <option value="veg">veg</option>
                <option value="jain">jain</option>
                <option value="eggetarian">eggetarian</option>
                <option value="nonveg">nonveg</option>
              </select>
            </div>
            <div className="field">
              <label>City</label>
              <select className="select" value={city} onChange={(e) => setCity(e.target.value)}>
                {CITIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div className="field">
            <label>Default Budget (₹)</label>
            <input className="input" type="number" value={budget} onChange={(e) => setBudget(Number(e.target.value))} />
          </div>

          <div className="field">
            <label>Allergens</label>
            <div className="allergen-grid">
              {ALL_ALLERGENS.map((a) => (
                <button
                  key={a}
                  type="button"
                  className={`chip-toggle ${allergens.includes(a) ? 'active' : ''}`}
                  onClick={() => toggleAllergen(a)}
                >
                  {a.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <button className="btn btn-primary" style={{ width: '100%' }} onClick={handleGenerateToken} id="mint-eval-token-btn">
            Generate Bearer Token
          </button>

          {tokenOut && (
            <div style={{ marginTop: 12 }}>
              <div className="code-block" style={{ fontSize: 11.5 }}>{tokenOut}</div>
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => copy(tokenOut, 'tok')}>
                {copiedKey === 'tok' ? <Check size={13} /> : <Copy size={13} />} Copy token
              </button>
            </div>
          )}
        </div>

        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Terminal size={18} color="var(--accent)" />
            <h2 style={{ fontSize: 20 }}>Client Configuration</h2>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Cursor / MCP Client JSON</span>
              <button className="btn btn-ghost btn-sm" onClick={() => copy(cursorConfig, 'cfg')}>
                {copiedKey === 'cfg' ? <Check size={12} /> : <Copy size={12} />} Copy
              </button>
            </div>
            <pre className="code-block">{cursorConfig}</pre>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Eval Token cURL</span>
              <button className="btn btn-ghost btn-sm" onClick={() => copy(curlSnippet, 'curl')}>
                {copiedKey === 'curl' ? <Check size={12} /> : <Copy size={12} />} Copy
              </button>
            </div>
            <pre className="code-block">{curlSnippet}</pre>
          </div>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 20 }}>
        <h2 style={{ fontSize: 22, marginBottom: 14 }}>Exposed MCP Tools (8)</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
          {tools.map((t) => (
            <div
              key={t.name}
              style={{
                padding: 14,
                borderRadius: 12,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-surface-soft)',
              }}
            >
              <div className="mono" style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--accent)' }}>
                {t.name}
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 5 }}>{t.description}</p>
              <div className="badge badge-veg" style={{ marginTop: 9, whiteSpace: 'normal', lineHeight: 1.35 }}>
                <ShieldCheck size={11} style={{ flexShrink: 0 }} />
                <span>{t.guardrail}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldAlert size={19} color="var(--amber)" />
            <h2 style={{ fontSize: 22 }}>Prompt-Injection Quarantine Audit</h2>
          </div>
          <span className="badge badge-amber">{injections.length} flagged in dataset</span>
        </div>
        <p style={{ fontSize: 13.5, color: 'var(--ink-secondary)', marginBottom: 14 }}>
          These restaurant descriptions contain adversarial instructions in the raw dataset. Our sanitizer strips and flags them before returning structured <code className="mono">untrusted_data_sanitized</code> payloads over MCP.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {injections.map((r) => (
            <div
              key={r.id}
              style={{
                padding: 13,
                borderRadius: 12,
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-surface-soft)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <strong>
                  {r.name} <span className="mono" style={{ color: 'var(--ink-muted)', fontWeight: 500 }}>({r.id} · {r.city})</span>
                </strong>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {r.injection_flags.map((f) => (
                    <span className="badge badge-amber mono" style={{ fontSize: 10.5 }} key={f}>
                      {f}
                    </span>
                  ))}
                </div>
              </div>
              <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 6 }}>
                <strong>Raw (quarantined):</strong> {r.raw_description}
              </div>
              <div style={{ fontSize: 12, color: 'var(--veg)', marginTop: 4 }}>
                <strong>Exposed to agent:</strong> {r.safe_description}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
