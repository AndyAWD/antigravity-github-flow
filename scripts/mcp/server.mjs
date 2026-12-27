import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDirectExecution } from './git-exec.mjs';
import { GIT_TOOLS } from './git-tools.mjs';
import { GH_TOOLS } from './gh-tools.mjs';

function readPackageVersion() {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return pkg.version || '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export class GitHubFlowMcpHandler {
  constructor() {
    this.version = readPackageVersion();
    const allTools = [...GIT_TOOLS, ...GH_TOOLS];
    this.toolDefinitions = allTools.map((t) => t.definition);
    this.toolHandlers = new Map(allTools.map((t) => [t.definition.name, t.handler]));
  }

  async handleMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }

    const { id, method, params } = msg;
    const hasId = id !== undefined && id !== null;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    try {
      if (method === 'initialize') {
        return hasId
          ? {
              jsonrpc: '2.0',
              id,
              result: {
                protocolVersion: params?.protocolVersion || '2025-03-26',
                capabilities: { tools: {} },
                serverInfo: {
                  name: 'antigravity-github-flow-git',
                  version: this.version,
                },
              },
            }
          : null;
      }

      if (method === 'ping') {
        return hasId ? { jsonrpc: '2.0', id, result: {} } : null;
      }

      if (method === 'tools/list') {
        return hasId ? { jsonrpc: '2.0', id, result: { tools: this.toolDefinitions } } : null;
      }

      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const handler = this.toolHandlers.get(toolName);
        if (!handler) {
          return hasId
            ? {
                jsonrpc: '2.0',
                id,
                error: { code: -32602, message: `Unknown tool: ${String(toolName || '')}` },
              }
            : null;
        }

        try {
          const data = await handler(toolArgs);
          return hasId
            ? {
                jsonrpc: '2.0',
                id,
                result: {
                  content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
                },
              }
            : null;
        } catch (toolErr) {
          return hasId
            ? {
                jsonrpc: '2.0',
                id,
                result: {
                  content: [{ type: 'text', text: JSON.stringify({ error: toolErr?.message || String(toolErr) }, null, 2) }],
                  isError: true,
                },
              }
            : null;
        }
      }

      return hasId
        ? { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${String(method || '')}` } }
        : null;
    } catch (err) {
      return hasId
        ? { jsonrpc: '2.0', id, error: { code: -32603, message: err?.message || 'Internal error' } }
        : null;
    }
  }
}

/**
 * 啟動雙模 stdio JSON-RPC 2.0 伺服器（相容換行分隔與 Content-Length 封裝）。
 */
export function startMcpStdioServer(handler = new GitHubFlowMcpHandler()) {
  let buffer = Buffer.alloc(0);

  const writeResponse = (res, useContentLength) => {
    const json = JSON.stringify(res);
    if (useContentLength) {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  const dispatchParsed = (rawJson, useContentLength) => {
    const trimmed = rawJson.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, useContentLength);
      return;
    }
    void handler.handleMessage(parsed).then((res) => {
      if (res) writeResponse(res, useContentLength);
    });
  };

  const drainBuffer = () => {
    while (buffer.length > 0) {
      const preview = buffer.subarray(0, Math.min(buffer.length, 32)).toString('utf8');
      if (/^Content-Length:/i.test(preview)) {
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const headerStr = buffer.subarray(0, headerEnd).toString('utf8');
        const match = /Content-Length:\s*(\d+)/i.exec(headerStr);
        const contentLen = match ? Number(match[1]) : 0;
        const totalLen = headerEnd + 4 + contentLen;
        if (buffer.length < totalLen) return;
        const bodyStr = buffer.subarray(headerEnd + 4, totalLen).toString('utf8');
        buffer = buffer.subarray(totalLen);
        dispatchParsed(bodyStr, true);
      } else {
        const nlIdx = buffer.indexOf(0x0a);
        if (nlIdx === -1) return;
        const lineStr = buffer.subarray(0, nlIdx).toString('utf8');
        buffer = buffer.subarray(nlIdx + 1);
        dispatchParsed(lineStr, false);
      }
    }
  };

  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    drainBuffer();
  });
  process.stdin.on('end', () => process.exit(0));
  process.once('SIGINT', () => process.exit(0));
  process.once('SIGTERM', () => process.exit(0));
}

if (isDirectExecution(import.meta.url)) {
  startMcpStdioServer();
}
