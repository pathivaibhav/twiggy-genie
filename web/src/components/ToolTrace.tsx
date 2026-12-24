import { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, ShieldCheck, Wrench } from 'lucide-react';
import type { ToolTraceItem } from '../types';

export function ToolTrace({ items }: { items: ToolTraceItem[] }) {
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (!items || items.length === 0) return null;

  const hasBlock = items.some((i) => i.status === 'blocked' || (i.guardrail && i.guardrail.includes('ISOLATED')));
  const totalMs = items.reduce((s, i) => s + i.duration_ms, 0);

  return (
    <div className="trace-strip">
      <button className="trace-toggle" onClick={() => setOpen((o) => !o)} type="button">
        {hasBlock ? <ShieldAlert size={13} color="#b37412" /> : <Wrench size={12} />}
        <span>
          {items.length} MCP {items.length === 1 ? 'call' : 'calls'} · {totalMs}ms
        </span>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>

      {open && (
        <div className="trace-list">
          {items.map((item) => {
            const isExpanded = expandedId === item.id;
            const badgeClass =
              item.status === 'ok'
                ? item.guardrail?.includes('ISOLATED') || item.guardrail?.includes('GATE')
                  ? 'badge-amber'
                  : 'badge-veg'
                : 'badge-danger';

            return (
              <div className="trace-item" key={item.id}>
                <div className="trace-item-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span className="trace-tool-name">{item.tool}</span>
                    {item.guardrail && (
                      <span className={`badge ${badgeClass}`} style={{ fontSize: 10 }}>
                        {item.status === 'ok' ? <ShieldCheck size={10} /> : <ShieldAlert size={10} />}
                        {item.guardrail}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {item.duration_ms}ms
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '2px 6px', fontSize: 11 }}
                      onClick={() => setExpandedId(isExpanded ? null : item.id)}
                    >
                      {isExpanded ? 'Hide JSON' : 'JSON'}
                    </button>
                  </div>
                </div>
                <div className="trace-summary">{item.summary}</div>
                {isExpanded && (
                  <pre className="trace-json">
                    {JSON.stringify(
                      { arguments: item.args, response: item.result_preview },
                      null,
                      2
                    )}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
