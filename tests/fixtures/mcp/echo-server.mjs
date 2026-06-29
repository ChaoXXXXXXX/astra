import readline from 'node:readline';

const rl = readline.createInterface({ input: process.stdin });

rl.on('line', (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.method === 'notifications/initialized') return;

  if (message.method === 'initialize') {
    respond(message.id, {
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'echo-fixture', version: '0.1.0' },
    });
    return;
  }

  if (message.method === 'tools/list') {
    respond(message.id, {
      tools: [
        {
          name: 'echo',
          description: 'Echo text.',
          inputSchema: {
            type: 'object',
            properties: {
              text: { type: 'string' },
            },
            required: ['text'],
          },
        },
      ],
    });
    return;
  }

  if (message.method === 'tools/call') {
    respond(message.id, {
      content: [{ type: 'text', text: String(message.params?.arguments?.text ?? '') }],
    });
    return;
  }

  respondError(message.id, -32601, `Unknown method: ${message.method}`);
});

function respond(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function respondError(id, code, message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}
