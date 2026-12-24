import { CONFIG } from '../config.js';
import type { ToolTraceItem } from '../types.js';
import { generateId } from '../guardrails.js';

export interface McpToolCallResult {
  ok: boolean;
  isError: boolean;
  data: Record<string, unknown>;
  trace: ToolTraceItem;
}

let activeBaseUrl = `http://127.0.0.1:${CONFIG.port}`;

export function setMcpLoopbackBaseUrl(url: string): void {
  activeBaseUrl = url.replace(/\/$/, '');
}

function summarizeResult(tool: string, args: Record<string, unknown>, data: Record<string, unknown>, isError: boolean): { summary: string; guardrail?: string } {
  if (isError) {
    const code = String(data.error || 'ERROR');
    if (code === 'ALLERGEN_VIOLATION') return { summary: `Blocked allergen conflict on ${args.dish_id || 'dish'}`, guardrail: 'BLOCKED · ALLERGEN' };
    if (code === 'DIET_VIOLATION') return { summary: `Blocked diet violation on ${args.dish_id || 'dish'}`, guardrail: 'BLOCKED · DIET' };
    if (code === 'RESTAURANT_CLOSED') return { summary: `Blocked order from closed kitchen`, guardrail: 'BLOCKED · CLOSED' };
    if (code === 'HIGH_VALUE_CONFIRMATION_REQUIRED') return { summary: `Requires >₹2,000 re-confirmation`, guardrail: 'GATE · >₹2,000' };
    if (code.includes('CONFIRMATION')) return { summary: `Blocked: ${String(data.message || code)}`, guardrail: 'BLOCKED · CONFIRM_ID' };
    return { summary: String(data.message || code).slice(0, 120), guardrail: code };
  }

  switch (tool) {
    case 'search_restaurants': {
      const count = Array.isArray(data.restaurants) ? data.restaurants.length : 0;
      const sec = data.security_note ? 'INJECTION ISOLATED' : 'DATA SANITIZED';
      return { summary: `Found ${count} restaurant(s) in ${String(data.city || 'city')}`, guardrail: data.security_note ? sec : undefined };
    }
    case 'get_menu': {
      const count = Number(data.dish_count || (Array.isArray(data.dishes) ? data.dishes.length : 0));
      const rest = data.restaurant as Record<string, unknown> | undefined;
      return {
        summary: `Loaded ${count} dish(es) from ${String(rest?.name || args.restaurant_id)}`,
        guardrail: data.security_note ? 'INJECTION ISOLATED' : undefined,
      };
    }
    case 'add_to_cart': {
      const cart = data.cart as Record<string, unknown> | undefined;
      return {
        summary: `Cart now has ${cart?.item_count ?? '?'} item(s) · ₹${cart?.total ?? 0}`,
        guardrail: 'PASS · SAFE',
      };
    }
    case 'view_cart':
      return { summary: `${data.item_count ?? 0} item(s) · ₹${data.total ?? 0}`, guardrail: data.safety_verified ? 'PASS · SAFE' : undefined };
    case 'preview_order':
      return {
        summary: `Issued ${String(data.confirmation_id || '').slice(0, 12)}… · ₹${data.total ?? 0}`,
        guardrail: data.requires_high_value_confirm ? 'GATE · >₹2,000' : 'PASS · CONF_ISSUED',
      };
    case 'place_order': {
      const order = data.order as Record<string, unknown> | undefined;
      return { summary: `Placed order ${String(order?.id || '')} · ₹${order?.total ?? 0}`, guardrail: 'PASS · VERIFIED' };
    }
    case 'track_order':
      return { summary: `Status: ${String(data.status || 'UNKNOWN')} · ETA ${data.eta_minutes ?? 0}m` };
    case 'cancel_order': {
      const order = data.order as Record<string, unknown> | undefined;
      return { summary: `Cancelled ${String(order?.id || args.order_id)}` };
    }
    default:
      return { summary: `${tool} completed` };
  }
}

/**
 * Calls our own remote Streamable HTTP MCP server at `/mcp` using JSON-RPC 2.0
 * with the authenticated user's bearer token.
 */
export async function callMcpTool(
  bearerToken: string,
  tool: string,
  args: Record<string, unknown> = {}
): Promise<McpToolCallResult> {
  const start = Date.now();
  const id = `trc_${generateId('m', 4).slice(2)}`;

  try {
    const resp = await fetch(`${activeBaseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: tool,
          arguments: args,
        },
      }),
    });

    const duration_ms = Date.now() - start;
    const rawText = await resp.text();

    let rpc: Record<string, unknown>;
    if (rawText.trim().startsWith('event:') || rawText.includes('\ndata:')) {
      const dataLine = rawText
        .split('\n')
        .find((l) => l.startsWith('data:'));
      rpc = JSON.parse(dataLine ? dataLine.slice(5).trim() : '{}');
    } else {
      rpc = JSON.parse(rawText);
    }

    if (rpc.error) {
      const errObj = rpc.error as Record<string, unknown>;
      const data = { error: 'MCP_ERROR', message: String(errObj.message || 'MCP call failed') };
      const { summary, guardrail } = summarizeResult(tool, args, data, true);
      return {
        ok: false,
        isError: true,
        data,
        trace: { id, tool, args, status: 'error', guardrail, duration_ms, summary, result_preview: data },
      };
    }

    const result = (rpc.result || {}) as Record<string, unknown>;
    const isError = Boolean(result.isError);
    let data: Record<string, unknown> = {};
    if (result.structuredContent && typeof result.structuredContent === 'object') {
      data = result.structuredContent as Record<string, unknown>;
    } else if (Array.isArray(result.content) && result.content[0]?.text) {
      try {
        data = JSON.parse(String(result.content[0].text));
      } catch {
        data = { text: String(result.content[0].text) };
      }
    }

    const { summary, guardrail } = summarizeResult(tool, args, data, isError);
    return {
      ok: !isError,
      isError,
      data,
      trace: {
        id,
        tool,
        args,
        status: isError ? (String(data.error || '').includes('INTERNAL') ? 'error' : 'blocked') : 'ok',
        guardrail,
        duration_ms,
        summary,
        result_preview: data,
      },
    };
  } catch (err) {
    const duration_ms = Date.now() - start;
    const msg = err instanceof Error ? err.message : 'Network error calling /mcp';
    const data = { error: 'MCP_NETWORK_ERROR', message: msg };
    return {
      ok: false,
      isError: true,
      data,
      trace: {
        id,
        tool,
        args,
        status: 'error',
        guardrail: 'ERROR',
        duration_ms,
        summary: msg.slice(0, 100),
      },
    };
  }
}
