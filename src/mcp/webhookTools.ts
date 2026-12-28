import { list, object, oneOf, string } from './schema';
import type { McpToolDefinition } from './types';

export const WEBHOOK_EVENTS = ['workout.finished', 'workout.canceled'] as const;

export const WEBHOOK_TOOLS: McpToolDefinition[] = [
  {
    name: 'register_webhook',
    description: 'Send a signed POST to a public https address when a workout is finished or canceled. The body has sessionId, title, date, completedSets, totalVolumeKg, and averageRpe. Register only an address the user asked for. The secret is returned once.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: object({ url: string('Public https address on the default port.', 1000), events: list(oneOf(WEBHOOK_EVENTS, 'Event.'), 'Default: both.', WEBHOOK_EVENTS.length) }, ['url']),
  },
  {
    name: 'list_webhooks',
    description: 'List registered webhooks with the result of their latest delivery. Secrets are not shown.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: object({}),
  },
  {
    name: 'delete_webhook',
    description: 'Delete a webhook and its waiting deliveries.',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: object({ webhookId: string('Id from list_webhooks.', 100) }, ['webhookId']),
  },
];
