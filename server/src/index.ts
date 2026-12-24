import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, ROOT_DIR, getActiveLlmProvider } from './config.js';
import { seedDatabase } from './seed.js';
import { handleMcpHttpRequest } from './mcp.js';
import { authRouter } from './routes/auth.js';
import { commerceRouter } from './routes/commerce.js';
import { chatRouter } from './routes/chat.js';
import { groupsRouter } from './routes/groups.js';
import { evalRouter } from './routes/eval.js';
import { setMcpLoopbackBaseUrl } from './agent/mcpClient.js';

// Seed SQLite on startup (idempotent)
const stats = seedDatabase(false);

export const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'twiggy-genie',
    dataset: stats,
    mcp_endpoint: '/mcp',
    llm_provider: getActiveLlmProvider(),
    timestamp: new Date().toISOString(),
  });
});

// Remote Streamable HTTP MCP Endpoint (authenticated per user with Bearer token)
app.post('/mcp', handleMcpHttpRequest);
app.get('/mcp', handleMcpHttpRequest);
app.delete('/mcp', handleMcpHttpRequest);

// REST APIs
app.use('/api/auth', authRouter);
app.use('/api/eval', evalRouter);
app.use('/api/chat', chatRouter);
app.use('/api/groups', groupsRouter);
app.use('/api', commerceRouter);

// Serve built web frontend in production
const webDist = path.join(ROOT_DIR, 'dist/web');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) return next();
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

// Start server when run directly
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const server = app.listen(CONFIG.port, CONFIG.host, () => {
    setMcpLoopbackBaseUrl(`http://127.0.0.1:${CONFIG.port}`);
    console.log(
      `\n  Twiggy Genie server ready on http://localhost:${CONFIG.port}\n` +
        `  MCP Streamable HTTP endpoint: http://localhost:${CONFIG.port}/mcp\n` +
        `  Eval token contract:          POST http://localhost:${CONFIG.port}/api/eval/token\n` +
        `  Dataset: ${stats.restaurants} restaurants · ${stats.dishes} dishes\n` +
        `  Agent provider: ${getActiveLlmProvider().name} (${getActiveLlmProvider().model})\n`
    );
  });

  process.on('SIGTERM', () => server.close());
  process.on('SIGINT', () => server.close());
}
