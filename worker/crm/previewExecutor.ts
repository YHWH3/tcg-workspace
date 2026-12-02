import type { ProposeFactInput, SaveMessageDraftInput } from '../../shared/crm/conversations';
import type { Env } from '../auth';
import { createCommandRegistry, runCommand, type RunCommandOutcome } from './commands';
import { createS4ConversationCommandDefs } from './conversations';
import { createS4FactCommandDefs } from './facts';
import { SQLITE_NOW_MS } from './read';
import { rebirthPreArrivalKnownSource, type RebirthPreArrivalSource } from './externalBookings';

type PreArrivalSources = {
  booking: { id: string; rev: number; editionId: string; editionRev: number } | { rebirth: RebirthPreArrivalSource };
  factRevs: Record<string, number>;
};

export type CrmCommandPreviewPlan =
  | {
      kind: 'crm_command';
      command: 'message.save_draft';
      input: SaveMessageDraftInput;
      expected?: Record<string, number>;
      preArrival?: PreArrivalSources;
      summary: {
        targetId: string;
        previewFields: Record<string, unknown>;
        warnings?: string[];
      };
    }
  | {
      kind: 'crm_command';
      command: 'fact.propose';
      input: ProposeFactInput;
      expected?: Record<string, number>;
      summary: {
        targetId: string;
        previewFields: Record<string, unknown>;
        warnings?: string[];
      };
    };

export const ALLOWED_MCP_CRM_PREVIEW_COMMANDS = new Set(['message.save_draft', 'fact.propose'] as const);

/** The same source decision is used to show conflicts, approve, and fence the actual draft insert. */
export function preArrivalSourceCheck(env: Env, sources: PreArrivalSources, fence = false): D1PreparedStatement {
  const booking = sources.booking;
  const query = 'rebirth' in booking ? rebirthPreArrivalKnownSource(env, booking.rebirth) : {
    sql: `SELECT 1 FROM crm_bookings b JOIN crm_editions e ON b.edition_id = e.id
      WHERE b.id = ? AND b.rev = ? AND b.state = 'confirmed' AND e.id = ? AND e.rev = ? AND e.state IN ('open', 'closed')`,
    bindings: [booking.id, booking.rev, booking.editionId, booking.editionRev],
  };
  return env.DB.prepare(`SELECT CASE WHEN EXISTS (${query.sql}) AND NOT EXISTS (
      SELECT 1 FROM json_each(?) a LEFT JOIN crm_facts f ON f.id = a.key
      WHERE f.rev IS NOT a.value OR f.status IS NOT 'verified' OR f.review_by < ${SQLITE_NOW_MS}
    ) THEN 1 ELSE ${fence ? "json_extract('{', '$')" : '0'} END AS is_current`)
    .bind(...query.bindings, JSON.stringify(sources.factRevs));
}

export function isCrmCommandPreviewPlan(raw: unknown): raw is CrmCommandPreviewPlan {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const p = raw as { kind?: unknown; command?: unknown; input?: unknown; summary?: unknown };
  return (
    p.kind === 'crm_command' &&
    typeof p.command === 'string' &&
    ALLOWED_MCP_CRM_PREVIEW_COMMANDS.has(p.command as 'message.save_draft' | 'fact.propose') &&
    Boolean(p.input && typeof p.input === 'object' && !Array.isArray(p.input)) &&
    Boolean(p.summary && typeof p.summary === 'object' && !Array.isArray(p.summary))
  );
}

export async function executeApprovedCrmPreviewCommand(args: {
  env: Env;
  executionCtx: { waitUntil(p: Promise<unknown>): void };
  actorId: string;
  tokenHash: string;
  previewId: string;
  plan: CrmCommandPreviewPlan;
  approvalFence: () => D1PreparedStatement;
}): Promise<RunCommandOutcome> {
  if (!isCrmCommandPreviewPlan(args.plan)) {
    throw new Error('unsupported_crm_preview_command');
  }
  const definitions = [
    ...createS4ConversationCommandDefs(),
    ...createS4FactCommandDefs(),
  ];
  const def = definitions.find(d => d.name === args.plan.command)!;
  const sources = args.plan.command === 'message.save_draft' ? args.plan.preArrival : undefined;
  const registry = createCommandRegistry([{
    ...def,
    async plan(ctx) {
      if (sources && !(await preArrivalSourceCheck(args.env, sources).first<number>('is_current'))) {
        return { kind: 'refuse', error: 'stale' };
      }
      const planned = await def.plan(ctx);
      if (planned.kind === 'refuse') return planned;
      planned.fences.push(args.approvalFence);
      if (sources) planned.fences.push(preArrivalSourceCheck(args.env, sources, true));
      return planned;
    },
  }]);
  const requestId = `prv_${args.previewId.replace(/[^A-Za-z0-9_-]/g, '')}`.slice(0, 64);
  return runCommand({
    env: args.env,
    executionCtx: args.executionCtx,
    actorId: args.actorId,
    tokenHash: args.tokenHash,
    via: 'mcp',
    name: args.plan.command,
    envelope: {
      requestId,
      input: args.plan.input as unknown as Record<string, unknown>,
      ...(args.plan.expected ? { expected: args.plan.expected } : {}),
    },
    registry,
  });
}
