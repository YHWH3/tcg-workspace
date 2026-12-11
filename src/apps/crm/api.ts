import { z } from 'zod';
import {
  MerchantEvidenceResponseSchema,
  MerchantExportImportResponseSchema,
  type MerchantEvidenceFilter,
  type MerchantEvidenceResponse,
  type MerchantExportImportInput,
  type MerchantExportImportResponse,
} from '../../../shared/crm/merchantEvidence';
import {
  CapabilityAuditPageSchema,
  CapabilityChangeOutputSchema,
  CapabilityOverviewSchema,
  CommandErrorSchema,
  CrmHttpErrorSchema,
  CrmRetryableHttpErrorSchema,
  OWNER_PROTECTED_ERROR,
  REQUEST_ID_PATTERN,
  commandResultSchema,
  type CapabilityAuditPage,
  type CapabilityChangeInput,
  type CapabilityChangeOutput,
  type CapabilityOverview,
  type CommandError,
  type CommandResult,
  type CrmErrorCode,
} from '../../../shared/crm/contracts';
import {
  CrmConsentDtoSchema,
  CrmEndpointDtoSchema,
  DuplicatesPageResponseSchema,
  PersonDetailResponseSchema,
  type AddEndpointInput,
  type BackfillEndpointsInput,
  type CrmConsentDto,
  type CrmEndpointDto,
  type DismissDuplicateInput,
  type DuplicatesPageResponse,
  type PersonDetailResponse,
  type RecordConsentInput,
  type RetireEndpointInput,
  type SetPrimaryEndpointInput,
} from '../../../shared/crm/identity';
import {
  APPLICATION_CONVERT_TARGETS,
  HomeSummaryResponseSchema,
  ProgrammeSummaryDtoSchema,
  ProgrammesListResponseSchema,
  TimelineResponseSchema,
  type ConvertApplicationInput,
  type CreateApplicationFromSubmissionInput,
  type HomeSummaryResponse,
  type ProgrammeSummaryDto,
  type ProgrammesListResponse,
  type TimelineResponse,
  type UpdateProgrammeProfileInput,
} from '../../../shared/crm/programmes';
import {
  ChannelsOverviewResponseSchema,
  CrmChannelAccountDtoSchema,
  CrmTemplateDtoSchema,
  TemplatesListResponseSchema,
  type ChannelsOverviewResponse,
  type ConfigureChannelAccountInput,
  type CrmChannelAccountDto,
  type CrmTemplateDto,
  type PollChannelNowInput,
  type ProcessOutboxNowInput,
  type ResolveMessageReviewInput,
  type SetChannelAccountModeInput,
  type SubmitTemplateInput,
  type SyncTemplateStatusInput,
  type TemplatesListResponse,
  type UpsertTemplateInput,
} from '../../../shared/crm/channels';
import {
  ConversationDetailResponseSchema,
  ConversationsPageResponseSchema,
  CrmConversationDtoSchema,
  CrmFactDtoSchema,
  CrmMessageDtoSchema,
  FactsListResponseSchema,
  type AddMessageNoteInput,
  type AssignConversationInput,
  type ConversationDetailResponse,
  type ConversationsPageResponse,
  type FactsListResponse,
  type GenerateAiDraftInput,
  type LinkConversationPersonInput,
  type LogManualConversationInput,
  type ProposeFactInput,
  type RetireFactInput,
  type RetryMessageInput,
  type SaveMessageDraftInput,
  type SendMessageInput,
  type SetConversationStateInput,
  type SimulateInboundInput,
  type VerifyFactInput,
} from '../../../shared/crm/conversations';
import {
  PatronsReadResponseSchema,
  type HandoffOpportunityToProjectInput,
  type PatronsReadResponse,
} from '../../../shared/crm/pipelines';
import {
  MergeHistoryPageResponseSchema,
  MergePreviewResponseSchema,
  PersonMergeOutputSchema,
  PersonUnmergeOutputSchema,
  UnmergeConflictDtoSchema,
  type MergeHistoryPageResponse,
  type MergePreviewResponse,
  type PersonMergeInput,
  type PersonMergeOutput,
  type PersonUnmergeInput,
  type PersonUnmergeOutput,
  type UnmergeConflictDto,
} from '../../../shared/crm/merge';
import {
  BookingDetailResponseSchema,
  BookingScreeningResponseSchema,
  CrmAttendanceDtoSchema,
  CrmBookingDtoSchema,
  CrmEditionDtoSchema,
  CrmLedgerEntryDtoSchema,
  CrmMembershipDtoSchema,
  CrmMembershipSchemeDtoSchema,
  CrmParticipantDtoSchema,
  CrmPaymentRequestDtoSchema,
  CrmRefundPolicyDtoSchema,
  CrmRefundRequestDtoSchema,
  CrmScreeningDtoSchema,
  EditionDetailResponseSchema,
  EditionsListResponseSchema,
  MembershipsOverviewResponseSchema,
  MoneyOverviewResponseSchema,
  type AcceptWaitlistOfferInput,
  type ActivateOrRenewMembershipInput,
  type ApplyMembershipInput,
  type BookingDetailResponse,
  type BookingScreeningResponse,
  type CancelBookingInput,
  type CancelMembershipInput,
  type CompleteEditionInput,
  type ConfigureRefundPolicyInput,
  type ConfirmBookingInput,
  type CreatePaymentRequestInput,
  type CrmAttendanceDto,
  type CrmBookingDto,
  type CrmEditionDto,
  type CrmLedgerEntryDto,
  type CrmMembershipDto,
  type CrmMembershipSchemeDto,
  type CrmParticipantDto,
  type CrmPaymentRequestDto,
  type CrmRefundPolicyDto,
  type CrmRefundRequestDto,
  type CrmScreeningDto,
  type DecideMembershipInput,
  type DecideRefundInput,
  type EditionDetailResponse,
  type EditionsListResponse,
  type HoldBookingInput,
  type IssueRefundInput,
  type MembershipsOverviewResponse,
  type MoneyOverviewResponse,
  type OfferWaitlistInput,
  type RecordAttendanceInput,
  type RecordManualReceiptInput,
  type RequestBookingInput,
  type RequestRefundInput,
  type ReverseLedgerEntryInput,
  type ReviewScreeningInput,
  type TransferBookingInput,
  type UpdateParticipantInput,
  type UpsertEditionInput,
  type UpsertMembershipSchemeInput,
  type UpsertScreeningInput,
} from '../../../shared/crm/operations';
import type { PublicUser } from '../../../shared/types';
import { RebirthFollowUpsResponseSchema, type RebirthFollowUpsResponse } from '../../../shared/crm/externalBookings';
import type {
  ExtBookingDetailResponse,
  ExtBookingsListResponse,
  ExtCoordinateInput,
  ExtEventMapInput,
  ExtEventReportResponse,
  ExtLinkPersonInput,
  ExtQuarantineResolveInput,
  ExtReviewsResponse,
  ExtSourceStateInput,
} from '../../../shared/crm/externalBookings';
import { CrmReportsResponseSchema, type CrmReportQuery, type CrmReportsResponse } from '../../../shared/crm/reports';
import {
  CrmPaymentAccountDtoSchema,
  CrmPaymentLinkDtoSchema,
  CrmPaymentReviewDtoSchema,
  NativePaymentsResponseSchema,
  type ApplyUnmatchedPaymentInput,
  type ConfigurePaymentAccountInput,
  type CreatePaymentLinkInput,
  type NativePaymentsResponse,
  type PaymentLinkRefInput,
  type ResolvePaymentReviewInput,
} from '../../../shared/crm/payments';
import { api, ApiError, getToken } from '../../core/api';
import {
  currentCrmIdentityKey,
  handleCrmAuthFailure,
  notifyCrmStatusUpdated,
} from '../../core/crmStatus';

export type CrmTransportFailureKind =
  | 'offline'
  | 'retryable_http'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'bad_response'
  | 'http'
  | 'identity_changed';

export class CrmTransportError extends Error {
  readonly kind: CrmTransportFailureKind;
  readonly status: number;
  readonly code?: string;
  readonly retryable: boolean;
  readonly requestId?: string;
  readonly userMessage: string;

  constructor(opts: {
    kind: CrmTransportFailureKind;
    status: number;
    code?: string;
    retryable: boolean;
    requestId?: string;
    userMessage: string;
    message?: string;
  }) {
    super(opts.message ?? opts.userMessage);
    this.name = 'CrmTransportError';
    this.kind = opts.kind;
    this.status = opts.status;
    this.code = opts.code;
    this.retryable = opts.retryable;
    this.requestId = opts.requestId;
    this.userMessage = opts.userMessage;
  }
}

export function generateCrmRequestId(): string {
  const raw =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  const id = `crm_${raw}`.slice(0, 64);
  if (!REQUEST_ID_PATTERN.test(id)) {
    throw new Error('Generated invalid requestId');
  }
  return id;
}

export interface RunCrmCommandOptions {
  requestId?: string;
  expected?: Record<string, number>;
  maxTransientRetries?: number;
  retryDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isIdentityChangedError(err: unknown): boolean {
  return err instanceof CrmTransportError && err.kind === 'identity_changed';
}

interface CrmSessionBinding {
  identityKey: string;
  token: string;
  storageUid: string | null;
}

function captureCrmSessionBinding(requestId?: string): CrmSessionBinding {
  const identityKey = currentCrmIdentityKey();
  const token = getToken();
  const storageUid = typeof localStorage !== 'undefined' ? localStorage.getItem('ws_uid') : null;
  if (!identityKey || !token) {
    throw new CrmTransportError({
      kind: 'unauthenticated',
      status: 401,
      code: 'unauthenticated',
      retryable: false,
      requestId,
      userMessage: 'Your session expired. Sign in again to continue.',
    });
  }
  return { identityKey, token, storageUid };
}

function isSameSession(binding: CrmSessionBinding): boolean {
  if (currentCrmIdentityKey() !== binding.identityKey) return false;
  if (getToken() !== binding.token) return false;
  if (typeof localStorage !== 'undefined' && localStorage.getItem('ws_uid') !== binding.storageUid) {
    return false;
  }
  return true;
}

function assertSameSession(binding: CrmSessionBinding, requestId?: string): void {
  if (!isSameSession(binding)) {
    throw new CrmTransportError({
      kind: 'identity_changed',
      status: 0,
      code: 'identity_changed',
      retryable: false,
      requestId,
      userMessage: 'Signed-in account changed before the request completed.',
    });
  }
}

export async function runCrmCommand<O>(
  name: string,
  input: Record<string, unknown>,
  outputSchema: z.ZodType<O>,
  opts: RunCrmCommandOptions = {},
): Promise<CommandResult<O> | CommandError> {
  const requestId = opts.requestId ?? generateCrmRequestId();
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    throw new Error('Invalid CRM command requestId');
  }

  const maxRetries = opts.maxTransientRetries ?? 1;
  const retryDelayMs = opts.retryDelayMs ?? 250;
  const resultSchema = commandResultSchema(outputSchema);
  const envelope = {
    requestId,
    input,
    ...(opts.expected && Object.keys(opts.expected).length > 0 ? { expected: opts.expected } : {}),
  };

  // Bind the entire command lifecycle (and any retries) to the original user,
  // token, and access epoch so a replacement account's credentials can never be reused.
  const binding = captureCrmSessionBinding(requestId);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${binding.token}`,
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    assertSameSession(binding, requestId);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new CrmTransportError({
        kind: 'offline',
        status: 0,
        code: 'offline',
        retryable: true,
        requestId,
        userMessage: 'Capability changes need a connection',
      });
    }

    let res: Response;
    try {
      res = await fetch(`/api/crm/commands/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(envelope),
      });
    } catch {
      assertSameSession(binding, requestId);
      const online = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (online && attempt < maxRetries) {
        if (retryDelayMs > 0) await sleep(retryDelayMs);
        assertSameSession(binding, requestId);
        continue;
      }
      throw new CrmTransportError({
        kind: 'offline',
        status: 0,
        code: 'network_error',
        retryable: true,
        requestId,
        userMessage: online
          ? 'Connection dropped before the server replied. Retry to confirm safely.'
          : 'Capability changes need a connection',
      });
    }

    assertSameSession(binding, requestId);
    const rawText = await res.text();
    assertSameSession(binding, requestId);

    let parsedJson: unknown = null;
    try {
      parsedJson = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsedJson = null;
    }

    if (res.status === 401) {
      handleCrmAuthFailure('unauthenticated', binding.identityKey);
      throw new CrmTransportError({
        kind: 'unauthenticated',
        status: 401,
        code: 'unauthenticated',
        retryable: false,
        requestId,
        userMessage: 'Your session expired. Sign in again to continue.',
      });
    }

    if (res.status === 403 || res.status === 404) {
      const httpErr = CrmHttpErrorSchema.safeParse(parsedJson);
      const code = httpErr.success ? httpErr.data.error : res.status === 403 ? 'forbidden' : 'not_found';
      handleCrmAuthFailure(res.status === 403 ? 'forbidden' : 'not_found', binding.identityKey);
      throw new CrmTransportError({
        kind: res.status === 403 ? 'forbidden' : 'not_found',
        status: res.status,
        code,
        retryable: false,
        requestId,
        userMessage:
          res.status === 403
            ? 'You no longer have permission to perform this change.'
            : 'CRM is unavailable right now.',
      });
    }

    if (res.status === 503) {
      const retryableErr = CrmRetryableHttpErrorSchema.safeParse(parsedJson);
      if (retryableErr.success) {
        if (attempt < maxRetries) {
          if (retryDelayMs > 0) await sleep(retryDelayMs);
          assertSameSession(binding, requestId);
          continue;
        }
        throw new CrmTransportError({
          kind: 'retryable_http',
          status: 503,
          code: retryableErr.data.error,
          retryable: true,
          requestId,
          userMessage: 'The server was interrupted before confirming. Retry to finish safely.',
        });
      }
    }

    if (!res.ok) {
      const httpErr = CrmHttpErrorSchema.safeParse(parsedJson);
      throw new CrmTransportError({
        kind: 'http',
        status: res.status,
        code: httpErr.success ? httpErr.data.error : undefined,
        retryable: res.status >= 500,
        requestId,
        userMessage: 'The change could not be completed. Refresh and try again.',
      });
    }

    const okResult = resultSchema.safeParse(parsedJson);
    if (okResult.success) {
      assertSameSession(binding, requestId);
      return okResult.data;
    }

    const cmdError = CommandErrorSchema.safeParse(parsedJson);
    if (cmdError.success) {
      assertSameSession(binding, requestId);
      if (cmdError.data.error === 'unauthenticated') {
        handleCrmAuthFailure('unauthenticated', binding.identityKey);
      } else if (cmdError.data.error === 'forbidden') {
        handleCrmAuthFailure('forbidden', binding.identityKey);
      }
      return cmdError.data;
    }

    throw new CrmTransportError({
      kind: 'bad_response',
      status: res.status,
      retryable: false,
      requestId,
      userMessage: 'The server returned an unexpected response.',
    });
  }

  throw new CrmTransportError({
    kind: 'retryable_http',
    status: 503,
    retryable: true,
    requestId,
    userMessage: 'The change could not be confirmed. Retry to verify.',
  });
}

export async function grantCrmCapability(
  input: CapabilityChangeInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<CapabilityChangeOutput> | CommandError> {
  const binding = captureCrmSessionBinding(opts?.requestId);
  const payload = {
    userId: input.userId,
    capability: input.capability,
    scope: input.scope,
    ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
  };
  const outcome = await runCrmCommand('capability.grant', payload, CapabilityChangeOutputSchema, opts);
  assertSameSession(binding, opts?.requestId);
  if (outcome.ok && !outcome.result.already) {
    await notifyCrmStatusUpdated(input.userId, binding.identityKey);
    assertSameSession(binding, opts?.requestId);
  }
  return outcome;
}

export async function revokeCrmCapability(
  input: CapabilityChangeInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<CapabilityChangeOutput> | CommandError> {
  const binding = captureCrmSessionBinding(opts?.requestId);
  const payload = {
    userId: input.userId,
    capability: input.capability,
    scope: input.scope,
    ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
  };
  const outcome = await runCrmCommand('capability.revoke', payload, CapabilityChangeOutputSchema, opts);
  assertSameSession(binding, opts?.requestId);
  if (outcome.ok && !outcome.result.already) {
    await notifyCrmStatusUpdated(input.userId, binding.identityKey);
    assertSameSession(binding, opts?.requestId);
  }
  return outcome;
}

async function fetchCrmRead<T>(path: string, schema: z.ZodType<T>, optionalFeature = false): Promise<T> {
  const binding = captureCrmSessionBinding();
  try {
    const raw = await api<unknown>(path);
    assertSameSession(binding);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new CrmTransportError({
        kind: 'bad_response',
        status: 200,
        retryable: false,
        userMessage: 'The server returned an unexpected response.',
      });
    }
    assertSameSession(binding);
    return parsed.data;
  } catch (err) {
    if (err instanceof CrmTransportError) throw err;
    assertSameSession(binding);
    if (err instanceof ApiError) {
      if (err.status === 401) {
        handleCrmAuthFailure('unauthenticated', binding.identityKey);
        throw new CrmTransportError({
          kind: 'unauthenticated',
          status: 401,
          code: 'unauthenticated',
          retryable: false,
          userMessage: 'Your session expired. Sign in again to continue.',
        });
      }
      if (err.status === 403 || err.status === 404) {
        if (!optionalFeature) {
          handleCrmAuthFailure(err.status === 403 ? 'forbidden' : 'not_found', binding.identityKey);
        }
        throw new CrmTransportError({
          kind: err.status === 403 ? 'forbidden' : 'not_found',
          status: err.status,
          code: err.message,
          retryable: false,
          userMessage:
            err.status === 403
              ? 'You do not have permission to view CRM capability settings.'
              : 'CRM is unavailable right now.',
        });
      }
      if (err.status === 0) {
        throw new CrmTransportError({
          kind: 'offline',
          status: 0,
          code: 'offline',
          retryable: true,
          userMessage: 'Needs a connection to load CRM capability settings.',
        });
      }
      throw new CrmTransportError({
        kind: err.status === 503 ? 'retryable_http' : 'http',
        status: err.status,
        code: err.message,
        retryable: err.status >= 500,
        userMessage: 'Could not load CRM settings right now. Retry when connected.',
      });
    }
    throw err;
  }
}

export function fetchCapabilityOverview(): Promise<CapabilityOverview> {
  return fetchCrmRead('/api/crm/read/capabilities', CapabilityOverviewSchema);
}

export function fetchCapabilityAudit(cursor?: string | null): Promise<CapabilityAuditPage> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return fetchCrmRead(`/api/crm/read/capability-audit${qs}`, CapabilityAuditPageSchema);
}

export interface WorkspaceInviteRow {
  code: string;
  created_at: number;
  used_by: string | null;
  used_by_name?: string | null;
}

export interface WorkspaceUsersResponse {
  users: PublicUser[];
  seatsTotal: number;
}

async function callWorkspaceAdmin<T>(path: string, opts?: { method?: string; body?: unknown }): Promise<T> {
  const binding = captureCrmSessionBinding();
  try {
    const res = await api<T>(path, opts);
    assertSameSession(binding);
    return res;
  } catch (err) {
    if (err instanceof CrmTransportError) throw err;
    assertSameSession(binding);
    if (err instanceof ApiError && err.status === 401) {
      handleCrmAuthFailure('unauthenticated', binding.identityKey);
    }
    throw err;
  }
}

export function fetchWorkspaceAccounts(): Promise<[WorkspaceUsersResponse, { invites: WorkspaceInviteRow[] }]> {
  return Promise.all([
    callWorkspaceAdmin<WorkspaceUsersResponse>('/api/users'),
    callWorkspaceAdmin<{ invites: WorkspaceInviteRow[] }>('/api/invites'),
  ]);
}

export function createWorkspaceInvite(): Promise<{ code: string }> {
  return callWorkspaceAdmin<{ code: string }>('/api/invites', { method: 'POST' });
}

export function deleteWorkspaceInvite(code: string): Promise<{ ok: boolean }> {
  return callWorkspaceAdmin<{ ok: boolean }>(`/api/invites/${encodeURIComponent(code)}`, { method: 'DELETE' });
}

export function updateWorkspaceUserRole(userId: string, role: 'admin' | 'member'): Promise<{ ok: boolean }> {
  return callWorkspaceAdmin<{ ok: boolean }>(`/api/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: { role },
  });
}

export function disableWorkspaceUser(userId: string): Promise<{ ok: boolean; disabled: boolean; cleanupPending?: boolean }> {
  return callWorkspaceAdmin<{ ok: boolean; disabled: boolean; cleanupPending?: boolean }>(
    `/api/users/${encodeURIComponent(userId)}/disable`,
    { method: 'POST' },
  );
}

export function enableWorkspaceUser(userId: string): Promise<{ ok: boolean; disabled: boolean }> {
  return callWorkspaceAdmin<{ ok: boolean; disabled: boolean }>(
    `/api/users/${encodeURIComponent(userId)}/enable`,
    { method: 'POST' },
  );
}

export function deleteWorkspaceUser(userId: string): Promise<{ ok: boolean }> {
  return callWorkspaceAdmin<{ ok: boolean }>(`/api/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

export function renameWorkspaceUser(userId: string, name: string): Promise<{ ok: boolean; name?: string }> {
  return callWorkspaceAdmin<{ ok: boolean; name?: string }>(`/api/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: { name },
  });
}

/* ---------- S1 Identity commands & reads ---------- */

const AddEndpointOutputSchema = z.object({
  endpoint: CrmEndpointDtoSchema,
  already: z.boolean(),
}).strict();

const RetireEndpointOutputSchema = z.object({
  endpointId: z.string(),
  retired: z.boolean(),
}).strict();

const SetPrimaryEndpointOutputSchema = z.object({
  endpointId: z.string(),
  personId: z.string(),
}).strict();

const RecordConsentOutputSchema = z.object({
  consent: CrmConsentDtoSchema,
}).strict();

const DismissDuplicateOutputSchema = z.object({
  candidateId: z.string(),
  state: z.literal('dismissed'),
}).strict();

export const BackfillEndpointsOutputSchema = z.object({
  dryRun: z.boolean(),
  scanned: z.number().int(),
  wouldCreate: z.number().int(),
  created: z.number().int(),
  alreadyPresent: z.number().int(),
  skippedInvalid: z.number().int(),
  conflicts: z.array(z.object({
    personId: z.string(),
    kind: z.enum(['email', 'phone']),
    valueNorm: z.string(),
    existingPersonId: z.string(),
  }).strict()),
  candidatesCreated: z.number().int(),
  next: z.string().nullable(),
}).strict();
export type BackfillEndpointsOutput = z.infer<typeof BackfillEndpointsOutputSchema>;

export function fetchPersonDetail(personId: string): Promise<PersonDetailResponse> {
  return fetchCrmRead(`/api/crm/read/person/${encodeURIComponent(personId)}`, PersonDetailResponseSchema);
}

export function fetchDuplicates(state: 'open' | 'dismissed' = 'open', cursor?: string | null): Promise<DuplicatesPageResponse> {
  const params = new URLSearchParams({ state });
  if (cursor) params.set('cursor', cursor);
  return fetchCrmRead(`/api/crm/read/duplicates?${params.toString()}`, DuplicatesPageResponseSchema);
}

export function addPersonEndpoint(
  input: AddEndpointInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ endpoint: CrmEndpointDto; already: boolean }> | CommandError> {
  return runCrmCommand('person.add_endpoint', { ...input }, AddEndpointOutputSchema, opts);
}

export function retirePersonEndpoint(
  input: RetireEndpointInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ endpointId: string; retired: boolean }> | CommandError> {
  return runCrmCommand('person.retire_endpoint', { ...input }, RetireEndpointOutputSchema, opts);
}

export function setPrimaryPersonEndpoint(
  input: SetPrimaryEndpointInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ endpointId: string; personId: string }> | CommandError> {
  return runCrmCommand('person.set_primary_endpoint', { ...input }, SetPrimaryEndpointOutputSchema, opts);
}

export function recordPersonConsent(
  input: RecordConsentInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ consent: CrmConsentDto }> | CommandError> {
  return runCrmCommand('person.record_consent', { ...input }, RecordConsentOutputSchema, opts);
}

export function dismissDuplicateCandidate(
  input: DismissDuplicateInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ candidateId: string; state: 'dismissed' }> | CommandError> {
  return runCrmCommand('duplicates.dismiss', { ...input }, DismissDuplicateOutputSchema, opts);
}

export function runEndpointBackfill(
  input: BackfillEndpointsInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<BackfillEndpointsOutput> | CommandError> {
  return runCrmCommand('endpoints.backfill', { ...input }, BackfillEndpointsOutputSchema, opts);
}

// ---------------------------------------------------------------------------
// S2 Programmes, Enquiries, Applications, Timeline & Home My Work APIs
// ---------------------------------------------------------------------------

const UpdateProgrammeProfileOutputSchema = z.object({
  programme: ProgrammeSummaryDtoSchema,
  already: z.boolean(),
}).strict();

const CreateApplicationOutputSchema = z.object({
  applicationId: z.string().min(1),
  already: z.boolean(),
  personId: z.string().nullable(),
  programmeSlug: z.string().nullable(),
}).strict();

const ConvertApplicationOutputSchema = z.object({
  applicationId: z.string().min(1),
  convertedRecordId: z.string().min(1),
  targetKind: z.enum(APPLICATION_CONVERT_TARGETS),
  already: z.boolean(),
}).strict();

export function fetchProgrammes(): Promise<ProgrammesListResponse> {
  return fetchCrmRead('/api/crm/read/programmes', ProgrammesListResponseSchema);
}

export function updateProgrammeProfile(
  input: UpdateProgrammeProfileInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ programme: ProgrammeSummaryDto; already: boolean }> | CommandError> {
  return runCrmCommand('programme.update_profile', { ...input }, UpdateProgrammeProfileOutputSchema, opts);
}

export function createApplicationFromSubmission(
  input: CreateApplicationFromSubmissionInput,
  opts?: RunCrmCommandOptions,
): Promise<
  | CommandResult<{ applicationId: string; already: boolean; personId: string | null; programmeSlug: string | null }>
  | CommandError
> {
  return runCrmCommand('application.create_from_submission', { ...input }, CreateApplicationOutputSchema, opts);
}

export function convertApplication(
  input: ConvertApplicationInput,
  opts?: RunCrmCommandOptions,
): Promise<
  | CommandResult<{
      applicationId: string;
      convertedRecordId: string;
      targetKind: ConvertApplicationInput['targetKind'];
      already: boolean;
    }>
  | CommandError
> {
  return runCrmCommand('application.convert', { ...input }, ConvertApplicationOutputSchema, opts);
}

export function fetchTimeline(
  subjectId: string,
  cursor?: string,
  limit = 30,
): Promise<TimelineResponse> {
  const qs = new URLSearchParams({ subject: subjectId, limit: String(limit) });
  if (cursor) qs.set('cursor', cursor);
  return fetchCrmRead(`/api/crm/read/timeline?${qs.toString()}`, TimelineResponseSchema);
}

export function fetchCrmHome(): Promise<HomeSummaryResponse> {
  return fetchCrmRead('/api/crm/read/home', HomeSummaryResponseSchema);
}

// ---------------------------------------------------------------------------
// S4 Conversations & Verified Facts APIs
// ---------------------------------------------------------------------------

export function fetchFacts(opts?: { programmeSlug?: string; status?: string; includeStale?: boolean }): Promise<FactsListResponse> {
  const qs = new URLSearchParams();
  if (opts?.programmeSlug) qs.set('programme', opts.programmeSlug);
  if (opts?.status) qs.set('status', opts.status);
  if (opts?.includeStale === false) qs.set('includeStale', 'false');
  const q = qs.toString();
  return fetchCrmRead(`/api/crm/read/facts${q ? `?${q}` : ''}`, FactsListResponseSchema);
}

export function proposeCrmFact(input: ProposeFactInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('fact.propose', { ...input }, z.object({ fact: CrmFactDtoSchema }).strict(), opts);
}

export function verifyCrmFact(input: VerifyFactInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('fact.verify', { ...input }, z.object({ fact: CrmFactDtoSchema }).strict(), opts);
}

export function retireCrmFact(input: RetireFactInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('fact.retire', { ...input }, z.object({ fact: CrmFactDtoSchema }).strict(), opts);
}

export function fetchConversations(opts?: { filter?: string; channel?: string; cursor?: string }): Promise<ConversationsPageResponse> {
  const qs = new URLSearchParams();
  if (opts?.filter) qs.set('filter', opts.filter);
  if (opts?.channel) qs.set('channel', opts.channel);
  if (opts?.cursor) qs.set('cursor', opts.cursor);
  const q = qs.toString();
  return fetchCrmRead(`/api/crm/read/conversations${q ? `?${q}` : ''}`, ConversationsPageResponseSchema);
}

export function fetchConversationDetail(id: string): Promise<ConversationDetailResponse> {
  return fetchCrmRead(`/api/crm/read/conversation/${encodeURIComponent(id)}`, ConversationDetailResponseSchema);
}

export function logManualConversation(input: LogManualConversationInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'conversation.log_manual',
    { ...input },
    z.object({ conversation: CrmConversationDtoSchema, message: CrmMessageDtoSchema }).strict(),
    opts,
  );
}

export function simulateInboundConversation(input: SimulateInboundInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'conversation.simulate_inbound',
    { ...input },
    z.object({
      already: z.boolean(),
      conversationId: z.string(),
      messageId: z.string(),
      personId: z.string().nullable(),
    }).strict(),
    opts,
  );
}

export function linkConversationPerson(input: LinkConversationPersonInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'conversation.link_person',
    { ...input },
    z.object({ conversationId: z.string(), personId: z.string() }).strict(),
    opts,
  );
}

export function assignConversation(input: AssignConversationInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'conversation.assign',
    { ...input },
    z.object({ conversationId: z.string(), assigneeId: z.string().nullable() }).strict(),
    opts,
  );
}

export function setConversationState(input: SetConversationStateInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'conversation.set_state',
    { ...input },
    z.object({ conversationId: z.string(), state: z.string() }).strict(),
    opts,
  );
}

export function addConversationNote(input: AddMessageNoteInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'message.add_note',
    { ...input },
    z.object({ message: CrmMessageDtoSchema }).strict(),
    opts,
  );
}

export function saveConversationDraft(input: SaveMessageDraftInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'message.save_draft',
    { ...input },
    z.object({ message: CrmMessageDtoSchema }).strict(),
    opts,
  );
}

export function sendConversationMessage(input: SendMessageInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'message.send',
    { ...input },
    z.object({ message: CrmMessageDtoSchema, receiptId: z.string() }).strict(),
    opts,
  );
}

export function retryConversationMessage(input: RetryMessageInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'message.retry',
    { ...input },
    z.object({ messageId: z.string(), receiptId: z.string() }).strict(),
    opts,
  );
}

export function generateAiConversationDraft(input: GenerateAiDraftInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'message.generate_ai_draft',
    { ...input },
    z.object({
      message: CrmMessageDtoSchema,
      citedFactIds: z.array(z.string()),
      unconfirmedItems: z.array(z.string()),
      staleFactWarnings: z.array(z.string()),
    }).strict(),
    opts,
  );
}

// ---------------------------------------------------------------------------
// P3 Channels, Templates, Polling & Delivery Review APIs (S5, S11, S12)
// ---------------------------------------------------------------------------

export function fetchChannelsOverview(): Promise<ChannelsOverviewResponse> {
  return fetchCrmRead('/api/crm/read/channels', ChannelsOverviewResponseSchema);
}

export function fetchCrmTemplates(opts?: { channel?: string; status?: string }): Promise<TemplatesListResponse> {
  const qs = new URLSearchParams();
  if (opts?.channel) qs.set('channel', opts.channel);
  if (opts?.status) qs.set('status', opts.status);
  const q = qs.toString();
  return fetchCrmRead(`/api/crm/read/templates${q ? `?${q}` : ''}`, TemplatesListResponseSchema);
}

export function configureChannelAccount(
  input: ConfigureChannelAccountInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ account: CrmChannelAccountDto }> | CommandError> {
  return runCrmCommand(
    'channel.configure',
    { ...input },
    z.object({ account: CrmChannelAccountDtoSchema }).strict(),
    opts,
  );
}

export function setChannelAccountMode(
  input: SetChannelAccountModeInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ account: CrmChannelAccountDto }> | CommandError> {
  return runCrmCommand(
    'channel.set_mode',
    { ...input },
    z.object({ account: CrmChannelAccountDtoSchema }).strict(),
    opts,
  );
}

export function pollChannelAccountNow(
  input: PollChannelNowInput,
  opts?: RunCrmCommandOptions,
) {
  return runCrmCommand(
    'channel.poll_now',
    { ...input },
    z.object({
      accountId: z.string(),
      leased: z.boolean(),
      ingested: z.number().int().nonnegative(),
      duplicatesSkipped: z.number().int().nonnegative(),
      optOutsRecorded: z.number().int().nonnegative(),
      cursor: z.string().nullable(),
      healthState: z.enum(['disconnected', 'connected', 'degraded', 'error']),
      hasMore: z.boolean().optional(),
      nextBackfillStart: z.number().int().positive().nullable().optional(),
    }).strict(),
    opts,
  );
}

export function upsertCrmTemplate(
  input: UpsertTemplateInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ template: CrmTemplateDto }> | CommandError> {
  return runCrmCommand(
    'template.upsert',
    { ...input },
    z.object({ template: CrmTemplateDtoSchema }).strict(),
    opts,
  );
}

export function submitCrmTemplate(
  input: SubmitTemplateInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ template: CrmTemplateDto }> | CommandError> {
  return runCrmCommand(
    'template.submit',
    { ...input },
    z.object({ template: CrmTemplateDtoSchema }).strict(),
    opts,
  );
}

export function syncCrmTemplateStatus(
  input: SyncTemplateStatusInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ template: CrmTemplateDto }> | CommandError> {
  return runCrmCommand(
    'template.sync_status',
    { ...input },
    z.object({ template: CrmTemplateDtoSchema }).strict(),
    opts,
  );
}

export function resolveMessageReview(
  input: ResolveMessageReviewInput,
  opts?: RunCrmCommandOptions,
) {
  return runCrmCommand(
    'message.resolve_review',
    { ...input },
    z.object({
      messageId: z.string(),
      status: z.enum(['sent', 'failed', 'cancelled']),
      providerReceipt: z.string().nullable(),
    }).strict(),
    opts,
  );
}

export function processOutboxNow(
  input: ProcessOutboxNowInput = {},
  opts?: RunCrmCommandOptions,
) {
  return runCrmCommand(
    'outbox.process_now',
    { ...input },
    z.object({
      expiredMovedToReview: z.number().int().nonnegative(),
      attempted: z.number().int().nonnegative(),
      sent: z.number().int().nonnegative(),
      requeued: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      reviewRequired: z.number().int().nonnegative(),
      cancelled: z.number().int().nonnegative(),
    }).strict(),
    opts,
  );
}

// ---------------------------------------------------------------------------
// S9 Pipelines & Patrons APIs
// ---------------------------------------------------------------------------

export function handoffOpportunityToProject(
  input: HandoffOpportunityToProjectInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ opportunityId: string; projectId: string; already: boolean }> | CommandError> {
  return runCrmCommand(
    'opportunity.handoff_project',
    { ...input },
    z.object({ opportunityId: z.string(), projectId: z.string(), already: z.boolean() }).strict(),
    opts,
  );
}

export function fetchPatrons(): Promise<PatronsReadResponse> {
  return fetchCrmRead('/api/crm/read/patrons', PatronsReadResponseSchema);
}

// ---------------------------------------------------------------------------
// S10 Reversible Contact Merge APIs
// ---------------------------------------------------------------------------

export function fetchMergePreview(survivorId: string, loserId: string): Promise<MergePreviewResponse> {
  const qs = new URLSearchParams({ survivorId, loserId });
  return fetchCrmRead(`/api/crm/read/merge-preview?${qs.toString()}`, MergePreviewResponseSchema);
}

export function fetchMergeHistory(opts?: { cursor?: string | null; personId?: string | null }): Promise<MergeHistoryPageResponse> {
  const qs = new URLSearchParams();
  if (opts?.cursor) qs.set('cursor', opts.cursor);
  if (opts?.personId) qs.set('personId', opts.personId);
  const q = qs.toString();
  return fetchCrmRead(`/api/crm/read/merges${q ? `?${q}` : ''}`, MergeHistoryPageResponseSchema);
}

export function mergePeople(
  input: PersonMergeInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<PersonMergeOutput> | CommandError> {
  return runCrmCommand('person.merge', { ...input }, PersonMergeOutputSchema, opts);
}

export function unmergePeople(
  input: PersonUnmergeInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<PersonUnmergeOutput> | CommandError> {
  return runCrmCommand('person.unmerge', { ...input }, PersonUnmergeOutputSchema, opts);
}

const UnmergeConflictsArraySchema = z.array(UnmergeConflictDtoSchema);

export function extractUnmergeConflicts(err: CommandError | unknown): UnmergeConflictDto[] {
  if (!err || typeof err !== 'object' || !('ok' in err) || (err as CommandError).ok !== false) {
    return [];
  }
  const cmdErr = err as CommandError;
  if (cmdErr.error !== 'stale' || cmdErr.detail?.reason !== 'unmerge_conflicts') {
    return [];
  }
  const parsed = UnmergeConflictsArraySchema.safeParse(cmdErr.detail?.conflicts);
  return parsed.success ? parsed.data : [];
}

// ---------------------------------------------------------------------------
// P4 Operational CRM: S6 Editions & Bookings, S7 Money, S8 Memberships
// ---------------------------------------------------------------------------

export function fetchEditions(opts?: { programmeSlug?: string; state?: string }): Promise<EditionsListResponse> {
  const qs = new URLSearchParams();
  if (opts?.programmeSlug) qs.set('programme', opts.programmeSlug);
  if (opts?.state) qs.set('state', opts.state);
  const q = qs.toString();
  return fetchCrmRead(`/api/crm/read/editions${q ? `?${q}` : ''}`, EditionsListResponseSchema);
}

export function fetchEditionDetail(editionId: string): Promise<EditionDetailResponse> {
  return fetchCrmRead(`/api/crm/read/edition/${encodeURIComponent(editionId)}`, EditionDetailResponseSchema);
}

export function fetchBookingDetail(bookingId: string): Promise<BookingDetailResponse> {
  return fetchCrmRead(`/api/crm/read/booking/${encodeURIComponent(bookingId)}`, BookingDetailResponseSchema);
}

export function fetchBookingScreening(bookingId: string): Promise<BookingScreeningResponse> {
  return fetchCrmRead(`/api/crm/read/booking/${encodeURIComponent(bookingId)}/screening`, BookingScreeningResponseSchema);
}

export function upsertEdition(
  input: UpsertEditionInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ edition: CrmEditionDto }> | CommandError> {
  return runCrmCommand('edition.upsert', { ...input }, z.object({ edition: CrmEditionDtoSchema }).strict(), opts);
}

export function requestBooking(
  input: RequestBookingInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ booking: CrmBookingDto; participants: CrmParticipantDto[] }> | CommandError> {
  return runCrmCommand(
    'booking.request',
    { ...input },
    z.object({ booking: CrmBookingDtoSchema, participants: z.array(CrmParticipantDtoSchema) }).strict(),
    opts,
  );
}

export function holdBooking(
  input: HoldBookingInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ booking: CrmBookingDto }> | CommandError> {
  return runCrmCommand('booking.hold', { ...input }, z.object({ booking: CrmBookingDtoSchema }).strict(), opts);
}

export function confirmBooking(
  input: ConfirmBookingInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ booking: CrmBookingDto }> | CommandError> {
  return runCrmCommand('booking.confirm', { ...input }, z.object({ booking: CrmBookingDtoSchema }).strict(), opts);
}

export function cancelBooking(
  input: CancelBookingInput,
  opts?: RunCrmCommandOptions,
): Promise<
  | CommandResult<{
      booking: CrmBookingDto;
      refundReviewRequired?: boolean;
      refundableByCurrency?: { currency: string; netPaidMinor: number }[];
      cancellationPolicyText?: string | null;
    }>
  | CommandError
> {
  return runCrmCommand(
    'booking.cancel',
    { ...input },
    z
      .object({
        booking: CrmBookingDtoSchema,
        refundReviewRequired: z.boolean().optional(),
        refundableByCurrency: z.array(z.object({ currency: z.string(), netPaidMinor: z.number().int() }).strict()).optional(),
        cancellationPolicyText: z.string().nullable().optional(),
      })
      .strict(),
    opts,
  );
}

export function transferBooking(
  input: TransferBookingInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ booking: CrmBookingDto }> | CommandError> {
  return runCrmCommand('booking.transfer', { ...input }, z.object({ booking: CrmBookingDtoSchema }).strict(), opts);
}

export function offerWaitlist(
  input: OfferWaitlistInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ booking: CrmBookingDto }> | CommandError> {
  return runCrmCommand('waitlist.offer', { ...input }, z.object({ booking: CrmBookingDtoSchema }).strict(), opts);
}

export function acceptWaitlistOffer(
  input: AcceptWaitlistOfferInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ booking: CrmBookingDto }> | CommandError> {
  return runCrmCommand('waitlist.accept', { ...input }, z.object({ booking: CrmBookingDtoSchema }).strict(), opts);
}

export function updateParticipant(
  input: UpdateParticipantInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ participant: CrmParticipantDto }> | CommandError> {
  return runCrmCommand(
    'participant.update',
    { ...input },
    z.object({ participant: CrmParticipantDtoSchema }).strict(),
    opts,
  );
}

export function recordAttendance(
  input: RecordAttendanceInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ attendance: CrmAttendanceDto }> | CommandError> {
  return runCrmCommand(
    'attendance.record',
    { ...input },
    z.object({ attendance: CrmAttendanceDtoSchema }).strict(),
    opts,
  );
}

export function upsertScreening(
  input: UpsertScreeningInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ screening: CrmScreeningDto }> | CommandError> {
  return runCrmCommand('screening.upsert', { ...input }, z.object({ screening: CrmScreeningDtoSchema }).strict(), opts);
}

export function reviewScreening(
  input: ReviewScreeningInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ screening: CrmScreeningDto }> | CommandError> {
  return runCrmCommand('screening.review', { ...input }, z.object({ screening: CrmScreeningDtoSchema }).strict(), opts);
}

export function completeEdition(
  input: CompleteEditionInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ editionId: string; completedBookings: number }> | CommandError> {
  return runCrmCommand(
    'edition.complete',
    { ...input },
    z.object({ editionId: z.string(), completedBookings: z.number().int().nonnegative() }).strict(),
    opts,
  );
}

// S7 Money
export function fetchMoneyOverview(opts?: {
  objectType?: 'booking' | 'membership';
  objectId?: string;
  programmeSlug?: string;
}): Promise<MoneyOverviewResponse> {
  const qs = new URLSearchParams();
  if (opts?.objectType) qs.set('objectType', opts.objectType);
  if (opts?.objectId) qs.set('objectId', opts.objectId);
  if (opts?.programmeSlug) qs.set('programme', opts.programmeSlug);
  const q = qs.toString();
  return fetchCrmRead(`/api/crm/read/money${q ? `?${q}` : ''}`, MoneyOverviewResponseSchema);
}

export function fetchMerchantEvidence(filters: MerchantEvidenceFilter): Promise<MerchantEvidenceResponse> {
  const qs = new URLSearchParams();
  if (filters.kind) qs.set('kind', filters.kind);
  if (filters.currency) qs.set('currency', filters.currency);
  if (filters.source) qs.set('source', filters.source);
  if (filters.review) qs.set('review', filters.review);
  if (filters.cursor) qs.set('cursor', filters.cursor);
  const q = qs.toString();
  // Merchant evidence can be disabled independently of CRM access.
  return fetchCrmRead(`/api/crm/read/merchant-evidence${q ? `?${q}` : ''}`, MerchantEvidenceResponseSchema, true);
}

export async function importMerchantEvidenceCsv(
  input: MerchantExportImportInput,
): Promise<MerchantExportImportResponse> {
  const binding = captureCrmSessionBinding();
  try {
    const raw = await api<unknown>('/api/crm/merchant-evidence/import', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    assertSameSession(binding);
    const parsed = MerchantExportImportResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new CrmTransportError({
        kind: 'bad_response',
        status: 200,
        retryable: false,
        userMessage: 'The server returned an unexpected response.',
      });
    }
    assertSameSession(binding);
    return parsed.data;
  } catch (error) {
    assertSameSession(binding);
    if (error instanceof CrmTransportError) throw error;
    const status = (error as { status?: number })?.status;
    if (status === 404) {
      throw new CrmTransportError({ kind: 'not_found', status, retryable: false, userMessage: 'Razorpay evidence is disabled for this environment.' });
    }
    if (status === 403) {
      throw new CrmTransportError({ kind: 'forbidden', status, retryable: false, userMessage: 'Only the workspace owner can import Razorpay exports.' });
    }
    if (status === 401) {
      throw new CrmTransportError({ kind: 'unauthenticated', status, retryable: false, userMessage: 'Your session expired. Sign in again to continue.' });
    }
    const detail = error instanceof Error ? error.message : 'Import failed. Verify the selected CSV files.';
    throw new CrmTransportError({ kind: 'bad_response', status: status ?? 0, retryable: false, userMessage: detail });
  }
}

export function createPaymentRequest(
  input: CreatePaymentRequestInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ paymentRequest: CrmPaymentRequestDto }> | CommandError> {
  return runCrmCommand(
    'payment_request.create',
    { ...input },
    z.object({ paymentRequest: CrmPaymentRequestDtoSchema }).strict(),
    opts,
  );
}

export function recordManualReceipt(
  input: RecordManualReceiptInput,
  opts?: RunCrmCommandOptions,
): Promise<
  | CommandResult<{
      entry: CrmLedgerEntryDto;
      paymentStatus: 'unpaid' | 'part_paid' | 'paid' | 'overpaid' | 'refund_pending' | 'refunded';
      netPaidMinor: number;
      dueMinor: number;
      currency: string;
      bookingStateAfter: string | null;
    }>
  | CommandError
> {
  return runCrmCommand(
    'ledger.record_receipt',
    { ...input },
    z.object({
      entry: CrmLedgerEntryDtoSchema,
      paymentStatus: z.enum(['unpaid', 'part_paid', 'paid', 'overpaid', 'refund_pending', 'refunded']),
      netPaidMinor: z.number().int(),
      dueMinor: z.number().int().nonnegative(),
      currency: z.string(),
      bookingStateAfter: z.string().nullable(),
    }).strict(),
    opts,
  );
}

export function reverseLedgerEntry(
  input: ReverseLedgerEntryInput,
  opts?: RunCrmCommandOptions,
): Promise<
  | CommandResult<{
      reversalEntry: CrmLedgerEntryDto;
      paymentStatus: 'unpaid' | 'part_paid' | 'paid' | 'overpaid' | 'refund_pending' | 'refunded';
      netPaidMinor: number;
    }>
  | CommandError
> {
  return runCrmCommand(
    'ledger.reverse_entry',
    { ...input },
    z.object({
      reversalEntry: CrmLedgerEntryDtoSchema,
      paymentStatus: z.enum(['unpaid', 'part_paid', 'paid', 'overpaid', 'refund_pending', 'refunded']),
      netPaidMinor: z.number().int(),
    }).strict(),
    opts,
  );
}

export function configureRefundPolicy(
  input: ConfigureRefundPolicyInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ policy: CrmRefundPolicyDto }> | CommandError> {
  return runCrmCommand(
    'refund_policy.configure',
    { ...input },
    z.object({ policy: CrmRefundPolicyDtoSchema }).strict(),
    opts,
  );
}

export function requestRefund(
  input: RequestRefundInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ refundRequest: CrmRefundRequestDto }> | CommandError> {
  return runCrmCommand(
    'refund.request',
    { ...input },
    z.object({ refundRequest: CrmRefundRequestDtoSchema }).strict(),
    opts,
  );
}

export function decideRefund(
  input: DecideRefundInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ refundRequest: CrmRefundRequestDto }> | CommandError> {
  return runCrmCommand(
    'refund.decide',
    { ...input },
    z.object({ refundRequest: CrmRefundRequestDtoSchema }).strict(),
    opts,
  );
}

export function issueRefund(
  input: IssueRefundInput,
  opts?: RunCrmCommandOptions,
): Promise<
  | CommandResult<{
      refundRequest: CrmRefundRequestDto;
      entry: CrmLedgerEntryDto;
      paymentStatus: 'unpaid' | 'part_paid' | 'paid' | 'overpaid' | 'refund_pending' | 'refunded';
    }>
  | CommandError
> {
  return runCrmCommand(
    'refund.issue',
    { ...input },
    z.object({
      refundRequest: CrmRefundRequestDtoSchema,
      entry: CrmLedgerEntryDtoSchema,
      paymentStatus: z.enum(['unpaid', 'part_paid', 'paid', 'overpaid', 'refund_pending', 'refunded']),
    }).strict(),
    opts,
  );
}

// S8 Memberships
export function fetchMembershipsOverview(opts?: {
  schemeId?: string;
  personId?: string;
}): Promise<MembershipsOverviewResponse> {
  const qs = new URLSearchParams();
  if (opts?.schemeId) qs.set('schemeId', opts.schemeId);
  if (opts?.personId) qs.set('personId', opts.personId);
  const q = qs.toString();
  return fetchCrmRead(`/api/crm/read/memberships${q ? `?${q}` : ''}`, MembershipsOverviewResponseSchema);
}

export function upsertMembershipScheme(
  input: UpsertMembershipSchemeInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ scheme: CrmMembershipSchemeDto }> | CommandError> {
  return runCrmCommand(
    'membership_scheme.upsert',
    { ...input },
    z.object({ scheme: CrmMembershipSchemeDtoSchema }).strict(),
    opts,
  );
}

export function applyMembership(
  input: ApplyMembershipInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ membership: CrmMembershipDto }> | CommandError> {
  return runCrmCommand('membership.apply', { ...input }, z.object({ membership: CrmMembershipDtoSchema }).strict(), opts);
}

export function decideMembership(
  input: DecideMembershipInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ membership: CrmMembershipDto }> | CommandError> {
  return runCrmCommand(
    'membership.decide',
    { ...input },
    z.object({ membership: CrmMembershipDtoSchema }).strict(),
    opts,
  );
}

export function issueMembershipContributionRequest(
  input: ActivateOrRenewMembershipInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ membership: CrmMembershipDto; paymentRequestId: string }> | CommandError> {
  return runCrmCommand(
    'membership.issue_request',
    { ...input },
    z.object({ membership: CrmMembershipDtoSchema, paymentRequestId: z.string() }).strict(),
    opts,
  );
}

export function activateMembership(
  input: ActivateOrRenewMembershipInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ membership: CrmMembershipDto }> | CommandError> {
  return runCrmCommand(
    'membership.activate',
    { ...input },
    z.object({ membership: CrmMembershipDtoSchema }).strict(),
    opts,
  );
}

export function renewMembership(
  input: ActivateOrRenewMembershipInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ membership: CrmMembershipDto }> | CommandError> {
  return runCrmCommand(
    'membership.renew',
    { ...input },
    z.object({ membership: CrmMembershipDtoSchema }).strict(),
    opts,
  );
}

export function cancelMembership(
  input: CancelMembershipInput,
  opts?: RunCrmCommandOptions,
): Promise<CommandResult<{ membership: CrmMembershipDto }> | CommandError> {
  return runCrmCommand(
    'membership.cancel',
    { ...input },
    z.object({ membership: CrmMembershipDtoSchema }).strict(),
    opts,
  );
}

// Offline visibly-unconfirmed booking request intents (strictly account-scoped; NEVER claims a confirmed seat)
export interface OfflineBookingRequestIntent {
  id: string;
  editionId: string;
  editionTitle: string;
  bookerPersonId: string;
  bookerName: string;
  seats: number;
  priceOptionId: string | null;
  participantNames: string[];
  notes: string | null;
  createdAt: number;
  state: 'unconfirmed_local_request';
}

function offlineBookingIntentStorageKey(uid: string): string {
  return `crm_p4_offline_booking_intents:${uid}`;
}

export function listOfflineBookingIntents(uid: string | null | undefined): OfflineBookingRequestIntent[] {
  if (!uid || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(offlineBookingIntentStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineBookingRequestIntent =>
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.editionId === 'string' &&
        typeof item.bookerPersonId === 'string' &&
        typeof item.seats === 'number',
    );
  } catch {
    return [];
  }
}

export function saveOfflineBookingIntent(
  uid: string | null | undefined,
  intent: Omit<OfflineBookingRequestIntent, 'id' | 'createdAt' | 'state'>,
): OfflineBookingRequestIntent | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  const entry: OfflineBookingRequestIntent = {
    ...intent,
    id: generateCrmRequestId(),
    createdAt: Date.now(),
    state: 'unconfirmed_local_request',
  };
  const next = [entry, ...listOfflineBookingIntents(uid)].slice(0, 25);
  localStorage.setItem(offlineBookingIntentStorageKey(uid), JSON.stringify(next));
  return entry;
}

export function removeOfflineBookingIntent(uid: string | null | undefined, intentId: string): void {
  if (!uid || typeof localStorage === 'undefined') return;
  const next = listOfflineBookingIntents(uid).filter((i) => i.id !== intentId);
  if (next.length === 0) {
    localStorage.removeItem(offlineBookingIntentStorageKey(uid));
  } else {
    localStorage.setItem(offlineBookingIntentStorageKey(uid), JSON.stringify(next));
  }
}

const COMMAND_ERROR_MESSAGES: Record<CrmErrorCode, string> = {
  unauthenticated: 'Your session expired. Sign in again to continue.',
  forbidden: 'You do not have permission to change this capability.',
  not_found: 'That account was not found. Refresh the list and try again.',
  stale: 'Account or capability state changed before saving. The list has been refreshed.',
  idempotency_conflict: 'That request conflicted with an earlier change. Refresh and try again.',
  invalid_input: 'That capability change is not allowed for this account.',
  capacity_exceeded: 'Capacity limit reached.',
  hold_expired: 'Hold expired before confirmation.',
  window_closed: 'Messaging window is closed.',
  consent_withdrawn: 'Consent has been withdrawn.',
  provider_unavailable: 'Provider is temporarily unavailable. Retry shortly.',
  currency_mismatch: 'Currency mismatch.',
  approval_required: 'Approval is required before proceeding.',
  budget_exceeded: 'The response exceeded the size limit.',
  source_changed: 'The source record changed. Refresh and try again.',
};

export function describeCommandError(err: CommandError | CrmTransportError | unknown): string {
  if (err instanceof CrmTransportError) {
    return err.userMessage;
  }
  if (err && typeof err === 'object' && 'ok' in err && (err as CommandError).ok === false) {
    const cmdErr = err as CommandError;
    const reason = typeof cmdErr.detail?.reason === 'string' ? cmdErr.detail.reason : undefined;
    if (cmdErr.error === 'invalid_input' && reason) {
      switch (reason) {
        case 'guest_not_eligible':
          return 'Guests cannot hold CRM capabilities.';
        case 'self_grant':
          return 'You cannot change your own CRM capabilities.';
        case 'owner_implicit':
          return 'The workspace owner already holds every capability.';
        case 'account_disabled':
          return 'Disabled accounts cannot be granted CRM capabilities.';
        case 'not_admin':
          return 'Only admins can be granted Manage capabilities.';
        case 'unknown_capability':
          return 'This capability is not supported in this CRM version.';
        case 'unknown_scope':
          return 'That capability scope is not allowed or valid.';
        case 'endpoint_in_use':
          return 'This endpoint already belongs to another person (see Duplicate review).';
        case 'invalid_endpoint_format':
          return 'Enter a valid email address, phone number (with country code or 10-digit Indian mobile), or social handle.';
        case 'unknown_programme_slug':
          return 'Unknown TCG programme slug.';
        case 'invalid_programme_profile':
          return 'Please review the programme profile fields and try again.';
        case 'applications_board_missing':
          return 'Install the TCG Operating Pack in Workspace or CRM before creating applications.';
        case 'target_board_not_found':
          return 'Choose a valid destination database for conversion.';
        case 'same_person':
          return 'Choose two different people to merge.';
        case 'people_records_only':
          return 'Only records from the People database can be merged here.';
        case 'already_merged':
          return 'One of these person records has already been merged.';
        case 'survivor_archived':
          return 'The selected canonical person record is archived and cannot absorb another record.';
        case 'confirm_required':
          return 'Confirm the merge or unmerge action before continuing.';
        case 'ui_only':
          return 'Merging and unmerging people must be confirmed directly in the CRM interface.';
        case 'already_unmerged':
          return 'This merge has already been unmerged.';
        case 'expected_revisions_required':
          return 'Reload the reviewed records before confirming this merge or unmerge.';
        case 'person_merged_or_archived':
          return 'This person record has been merged or archived. Perform changes on the canonical contact instead.';
        case 'secret_name_required_for_production':
          return 'Provide a Worker secret binding name before enabling production transport.';
        case 'worker_secret_not_bound':
          return 'The configured Worker secret is not bound in this environment. Production transport stays disabled.';
        case 'zoho_config_incomplete_pending_O20':
          return 'Zoho Mail data centre, account ID, and sender address (O-20) are required before enabling production mode.';
        case 'zoho_production_pending_G3':
          return 'Zoho Mail production transport is blocked pending G3 verification of account pagination, body/header endpoints, and O-20/O-21.';
        case 'whatsapp_phone_number_id_required_pending_O04':
          return 'WhatsApp Phone Number ID (O-04) is required before enabling production mode.';
        case 'provider_channel_mismatch':
          return 'Selected provider does not match the chosen channel.';
        case 'edition_policy_unconfigured_pending_O05':
          return 'Edition capacity, hold duration, max group size, or confirmation policy must be configured first (pending O-05).';
        case 'cancellation_policy_unconfigured_pending_O06':
          return 'Configure the edition cancellation policy before cancelling a paid booking (pending O-06).';
        case 'price_option_required_pending_O05':
        case 'booking_price_unconfigured_pending_O05':
          return 'Select a configured price option before requesting or confirming a payment-gated booking (pending O-05).';
        case 'edition_not_open':
          return 'This edition is not open for new bookings.';
        case 'edition_event_mismatch':
          return 'An existing edition cannot be reassigned to a different Event record.';
        case 'edition_programme_locked_with_bookings':
          return 'Cannot reassign an edition programme after bookings have been recorded.';
        case 'max_group_size_exceeded':
          return 'Requested seats exceed this edition’s configured maximum group size.';
        case 'payment_required_before_confirm':
          return 'Full payment must be recorded in the ledger before confirming this booking.';
        case 'screening_not_cleared':
          return 'All active participants must be cleared in restricted screening before confirmation.';
        case 'foreign_contribution_blocked_pending_policy':
          return 'Foreign currency and foreign contributor receipts are blocked pending policy approval (O-14 / C-03).';
        case 'duplicate_receipt_key':
          return 'A receipt with this bank/evidence reference was already recorded.';
        case 'already_reversed':
          return 'This ledger entry has already been reversed.';
        case 'excessive_refund':
          return 'Refund amount exceeds the remaining net received balance for this record.';
        case 'self_approval_forbidden':
          return 'The person who requested a refund cannot approve it. Another team member with Refund approval permission must review it.';
        case 'refund_not_approved':
          return 'This refund requires approval before payout can be recorded.';
        case 'loser_has_financial_history_cannot_rewrite_ledger':
          return 'Cannot merge this contact as the loser because it has append-only payment/ledger history. Keep the financially active contact as canonical instead.';
        case 'scheme_policy_unconfigured_pending_O07':
          return 'Configure membership contribution amount, currency, and validity period before issuing requests or activating (pending O-07).';
        case 'contribution_receipt_required':
          return 'Record the membership contribution receipt in Money before activating or renewing.';
      }
    }
    if (cmdErr.error === 'forbidden' && reason === 'admin_required') {
      return 'Only workspace owners and admins with Merge permission can unmerge records.';
    }
    if (cmdErr.error === 'forbidden' && reason === 'restricted_screening_authority_required') {
      return 'Restricted screening access (`crm.restricted.read` for this programme) is required for this action.';
    }
    if (cmdErr.error === 'approval_required' && reason === 'independent_refund_approval_required') {
      return 'Independent refund approval from a second authorised reviewer is required before issuing this refund.';
    }
    if (cmdErr.error === 'capacity_exceeded') {
      return 'Not enough seats are currently available in this edition. Offer or join the waitlist instead.';
    }
    if (cmdErr.error === 'hold_expired') {
      return 'The seat hold expired before confirmation. Check availability or waitlist.';
    }
    if (cmdErr.error === 'currency_mismatch') {
      return 'Currency does not match the linked booking, payment request, or scheme currency.';
    }
    if (cmdErr.error === 'stale' && reason === 'unmerge_conflicts') {
      return 'Cannot unmerge cleanly because linked data changed after the merge. Review the conflicts below.';
    }
    if (cmdErr.error === 'budget_exceeded' && reason === 'merge_budget_exceeded') {
      return 'This merge touches more linked records than a single safe batch allows.';
    }
    return COMMAND_ERROR_MESSAGES[cmdErr.error] ?? 'Could not update capability. Refresh and retry.';
  }
  if (err instanceof ApiError && err.status === 0) {
    return 'Capability changes need a connection';
  }
  return 'Could not update capability. Refresh and retry.';
}

export function describeAccountError(err: unknown): { message: string; shouldRefresh: boolean } {
  if (err instanceof ApiError) {
    const body = err.body as { error?: unknown; message?: unknown } | null | undefined;
    const code = typeof body?.error === 'string' ? body.error : err.message;
    if (code === OWNER_PROTECTED_ERROR) {
      return { message: 'The owner account can only be changed by the owner.', shouldRefresh: true };
    }
    if (code === 'owner_only') {
      return { message: 'Only the workspace owner can rename another account.', shouldRefresh: false };
    }
    if (code === 'invalid_name') {
      return { message: 'Enter a valid account name (1 to 80 characters).', shouldRefresh: false };
    }
    if (code === 'account_or_authority_changed' || code === 'capacity_or_authority_changed') {
      return { message: 'Someone changed this account. The list has been refreshed.', shouldRefresh: true };
    }
    if (code === 'capacity_full') {
      return {
        message: 'All seven active places are in use. Free a place before restoring access.',
        shouldRefresh: true,
      };
    }
    if (code === 'connector_cleanup_pending') {
      return {
        message: 'Account remains disabled. Retry when connector revocation is available.',
        shouldRefresh: false,
      };
    }
    if (code === 'authority_changed') {
      return { message: 'Your admin access changed. The list has been refreshed.', shouldRefresh: true };
    }
    if (err.status === 0) {
      return { message: 'Connection lost. Retry when connected.', shouldRefresh: false };
    }
    if (err.status === 401) {
      return { message: 'Your session expired. Sign in again to continue.', shouldRefresh: false };
    }
    if (typeof body?.message === 'string' && body.message.trim()) {
      return { message: body.message, shouldRefresh: false };
    }
  }
  return { message: 'Account change failed. Refresh and try again.', shouldRefresh: false };
}

// ---------------------------------------------------------------------------------------------------------------
// P5A: externally managed bookings (Rebirth). Read-only imports plus team coordination; consequential actions stay
// in the source admin. Responses are validated loosely (shape owned by worker/crm/externalBookings.ts) and kept in
// memory only, bound to the current CRM session like every other CRM read.

export interface ExtListParams {
  source?: string;
  environment?: 'live' | 'test';
  event?: string;
  person?: string;
}

const LooseObject = z.record(z.string(), z.unknown());

function extQuery(params: ExtListParams): string {
  const qs = new URLSearchParams();
  qs.set('source', params.source ?? 'rebirth-booking');
  qs.set('environment', params.environment ?? 'live');
  if (params.event) qs.set('event', params.event);
  if (params.person) qs.set('person', params.person);
  return qs.toString();
}

export function fetchExternalBookings(params: ExtListParams = {}): Promise<ExtBookingsListResponse> {
  return fetchCrmRead(`/api/crm/read/external-bookings?${extQuery(params)}`, LooseObject) as unknown as Promise<ExtBookingsListResponse>;
}

export function fetchRebirthFollowUps(): Promise<RebirthFollowUpsResponse> {
  return fetchCrmRead('/api/crm/read/rebirth-follow-ups', RebirthFollowUpsResponseSchema);
}

export function fetchCrmReports(filters: CrmReportQuery = {}): Promise<CrmReportsResponse> {
  const query = new URLSearchParams();
  if (filters.from) query.set('from', filters.from);
  if (filters.to) query.set('to', filters.to);
  if (filters.renewalDays !== undefined) query.set('renewalDays', String(filters.renewalDays));
  return fetchCrmRead(`/api/crm/read/reports?${query}`, CrmReportsResponseSchema);
}

export function fetchExternalBookingDetail(source: string, environment: string, externalId: string): Promise<ExtBookingDetailResponse> {
  const path = `/api/crm/read/external-booking/${encodeURIComponent(source)}/${encodeURIComponent(environment)}/${encodeURIComponent(externalId)}`;
  return fetchCrmRead(path, LooseObject) as unknown as Promise<ExtBookingDetailResponse>;
}

export function fetchExternalEventReport(params: ExtListParams & { event: string }): Promise<ExtEventReportResponse> {
  return fetchCrmRead(`/api/crm/read/external-bookings/report?${extQuery(params)}`, LooseObject) as unknown as Promise<ExtEventReportResponse>;
}

export function fetchExternalReviews(): Promise<ExtReviewsResponse> {
  return fetchCrmRead('/api/crm/read/external-bookings/reviews', LooseObject) as unknown as Promise<ExtReviewsResponse>;
}

const RevOut = z.object({ rev: z.number() }).passthrough();

export function coordinateExternalBooking(input: ExtCoordinateInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('ext_booking.coordinate', input as unknown as Record<string, unknown>, RevOut, opts);
}

export function linkExternalBookingPerson(input: ExtLinkPersonInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('ext_booking.link_person', input as unknown as Record<string, unknown>, LooseObject, opts);
}

export function mapExternalEvent(input: ExtEventMapInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('ext_event.map', input as unknown as Record<string, unknown>, RevOut, opts);
}

export function setExternalSourceState(input: ExtSourceStateInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('ext_source.set_state', input as unknown as Record<string, unknown>, LooseObject, opts);
}

export function resolveExternalQuarantine(input: ExtQuarantineResolveInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('ext_quarantine.resolve', input as unknown as Record<string, unknown>, LooseObject, opts);
}

// P5B native payments (crm-p5b-v1). Command results describe intent; callers re-read /read/payments for outcomes.
export function fetchNativePayments(opts?: { objectType?: 'booking' | 'membership'; objectId?: string }): Promise<NativePaymentsResponse> {
  const qs = new URLSearchParams();
  if (opts?.objectType && opts.objectId) {
    qs.set('objectType', opts.objectType);
    qs.set('objectId', opts.objectId);
  }
  const q = qs.toString();
  return fetchCrmRead(`/api/crm/read/payments${q ? `?${q}` : ''}`, NativePaymentsResponseSchema);
}

const LinkResultSchema = z.object({ link: CrmPaymentLinkDtoSchema }).strict();

export function createPaymentLink(input: CreatePaymentLinkInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('payment_link.create', { ...input }, LinkResultSchema, { maxTransientRetries: 0, ...opts });
}
export function cancelPaymentLink(input: PaymentLinkRefInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('payment_link.cancel', { ...input }, LinkResultSchema, { maxTransientRetries: 0, ...opts });
}
export function recoverPaymentLink(input: PaymentLinkRefInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('payment_link.recover', { ...input }, LinkResultSchema, { maxTransientRetries: 0, ...opts });
}
export function processPaymentsNow(opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'payments.process_now',
    { maxItems: 3 },
    z.object({ events: z.number().int(), links: z.number().int(), staleLinks: z.number().int() }).strict(),
    opts,
  );
}
export function resolvePaymentReview(input: ResolvePaymentReviewInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand('payment_review.resolve', { ...input }, z.object({ review: CrmPaymentReviewDtoSchema }).strict(), opts);
}
export function applyUnmatchedPayment(input: ApplyUnmatchedPaymentInput, opts?: RunCrmCommandOptions) {
  return runCrmCommand(
    'payment_review.apply_unmatched',
    { ...input },
    z.object({ review: CrmPaymentReviewDtoSchema, ledgerEntryId: z.string(), paymentStatus: z.string() }).strict(),
    opts,
  );
}
export function configurePaymentAccount(input: Partial<ConfigurePaymentAccountInput> & Pick<ConfigurePaymentAccountInput, 'provider' | 'label' | 'mode' | 'providerAccountId'>, opts?: RunCrmCommandOptions) {
  return runCrmCommand('payment_account.configure', { ...input }, z.object({ account: CrmPaymentAccountDtoSchema }).strict(), opts);
}

const PAYMENT_REASON_TEXT: Record<string, string> = {
  provider_disabled: 'This payment account is not active here. Provider transport stays off until the owner approves activation.',
  open_link_exists: 'A payment link is already open for this item. Cancel it before creating another.',
  open_provider_link: 'A payment link is still open for this item. Cancel it (or wait for it to close) before recording a manual payment.',
  provider_payment_reference: 'Provider payment identifiers are recorded only from verified provider events. Use the reconciliation queue instead.',
  provider_refund_must_be_cited: 'Choose the processed provider refund as evidence instead of typing its identifier.',
  collection_paused_for_review: 'Collection is paused until the open payment review for this item is resolved.',
  refund_pending: 'Collection is paused while a refund is pending.',
  nothing_outstanding: 'Nothing is outstanding for this item.',
  no_authoritative_amount: 'This item has no agreed price yet, so no payment link can be created.',
  exceeds_outstanding: 'The amount is more than what is outstanding.',
  partial_collection_not_permitted: 'Partial collection is not permitted for this payment account.',
  first_min_partial_required: 'Set a minimum first payment for partial collection.',
  link_window_too_short: 'The place is held for too short a time to issue a link. Extend the hold first.',
  not_collectible: 'This booking or membership cannot be collected in its current state.',
  provider_operation_in_progress: 'A provider operation is in progress for this link. Try again in a minute.',
  authority_changed_before_provider_call: 'Your access changed before the provider was contacted. Nothing was sent.',
  residency_unverified: 'International or unverified payments stay on hold pending the foreign-contribution policy.',
  payment_already_applied: 'This payment has already been recorded.',
  provider_refund_already_recorded: 'That provider refund already backs another refund.',
  provider_refund_not_processed: 'The provider has not reported this refund as processed yet.',
  provider_refund_mismatch: 'The provider refund does not match this refund request.',
};

export function describePaymentError(err: unknown): string {
  if (err && typeof err === 'object' && 'ok' in err && (err as CommandError).ok === false) {
    const reason = (err as CommandError).detail?.reason;
    if (typeof reason === 'string' && PAYMENT_REASON_TEXT[reason]) return PAYMENT_REASON_TEXT[reason]!;
  }
  return describeCommandError(err);
}
