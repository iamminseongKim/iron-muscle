import { EXERCISES_DATABASE } from '../data/exercises';
import { displayExercise, languages, type Language } from '../i18n';
import type { Category, EquipmentType, Exercise, MuscleTarget, WorkoutSession } from '../types/workout';
import { summarizeAdaptiveSession } from '../utils/adaptiveAnalysis';
import { adaptiveExport } from '../utils/adaptiveExport';
import {
  AI_ROUTINE_EXAMPLE,
  buildAiRoutinePrompt,
  parseImportedWorkout,
} from '../utils/aiRoutineImport';
import { calculate1RM, KG_TO_LBS } from '../utils/calculations';
import { matchesExerciseSearch } from '../utils/exerciseSearch';
import { matchMachines } from '../utils/machineMatch';
import { describeGroups, describeRoutine, summarizeActive } from '../utils/workoutGroups';
import { CONTROL_STATUS_TOOLS, CONTROL_TOOLS } from './control';
import { exerciseHistory } from './history';
import { OUTPUT_SCHEMAS } from './outputs';
import { callRecordTool, RECORD_TOOLS } from './records';
import { integer, object, problemWith, string } from './schema';
import { WEBHOOK_EVENTS, WEBHOOK_TOOLS } from './webhookTools';
import {
  MCP_PROTOCOL_VERSION,
  MCP_STRUCTURED_VERSION,
  type AppCommand,
  type JsonRpcErrorResponse,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpContext,
  type McpPromptDefinition,
  type McpResourceDefinition,
  type McpScope,
  type McpToolDefinition,
  type WorkoutDraftRecord,
} from './types';

const DEFAULT_SERVER_NAME = 'iron-muscle-mcp';
const DEFAULT_SERVER_VERSION = '0.1.0';

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'search_exercises',
    description: 'Search the Iron Muscle exercise catalog (including custom exercises) across all 8 supported languages, aliases, and Korean initials.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search text in any supported language, alias, or Korean chosung.' },
        category: { type: 'string', enum: ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'fullbody'] },
        muscle: { type: 'string', description: 'MuscleTarget ID (e.g., chest, lats, quads, biceps, triceps).' },
        equipment: { type: 'string', enum: ['smith', 'barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'other'] },
        locale: { type: 'string', enum: Object.keys(languages), description: 'Display language for exercise names.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
  {
    name: 'list_workouts',
    description: 'List workout sessions filtered by date range, title/program query, programId, or target category.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date (YYYY-MM-DD, inclusive).' },
        to: { type: 'string', description: 'End date (YYYY-MM-DD, inclusive).' },
        query: { type: 'string', description: 'Case-insensitive substring match against session title or notes (e.g., W4D1).' },
        programId: { type: 'string', description: 'Exact programId match.' },
        category: { type: 'string', enum: ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'fullbody'] },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
    },
  },
  {
    name: 'get_workout_detail',
    description: 'Get full details, exercise groups, adaptive summary, and saved feedback (save_session_feedback) for a single workout session by id.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Workout session ID.' },
        locale: { type: 'string', enum: Object.keys(languages) },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'get_progress_summary',
    description: 'Summarize volume, completed sets, and estimated 1RM progression over recent sessions (optionally scoped to one exerciseId).',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        exerciseId: { type: 'string', description: 'Optional exerciseId to inspect per-session progression.' },
        limit: { type: 'integer', minimum: 1, maximum: 60, default: 12 },
        locale: { type: 'string', enum: Object.keys(languages) },
      },
    },
  },
  {
    name: 'get_active_workout',
    description: 'Return the currently active (in-progress) workout session, or null if none is active. Send summary: true during a workout unless every set is needed: the full answer is long.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'boolean', description: 'true: name, set count, and progress of each exercise, with full sets only for the current one. Default false.' },
        locale: { type: 'string', enum: Object.keys(languages) },
      },
    },
  },
  {
    name: 'get_gym_profile',
    description: 'Return the saved gym equipment profile (available machines, load types, weight units, and settings).',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_routines',
    description: 'Return saved reusable workout routines.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_routine',
    description: 'Return one saved routine with its exercises, groups, and planned sets.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: object({ routineId: string('Routine id from list_routines.', 200) }, ['routineId']),
  },
  {
    name: 'get_exercise_history',
    description: 'Return the sets (weight, reps, RPE) of one exercise over recent finished workouts, its personal records over all workouts, and the estimated 1RM trend. Each entry has machineBrand and weightUnit, and machines lists every machine used, so do not compare different machines directly. Get the id from search_exercises.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: object({ exerciseId: string('Catalog exercise id.', 200), limit: integer('Most recent workouts to return.', 1, 50, 10), machineBrand: string('Only this brand, e.g. "NewTech (뉴텍)", "NewTech", or "뉴텍".', 200), machineConfigId: string('Only this registered machine: gymId:configId from get_gym_profile, or from machines in the result. Workouts recorded without choosing a registered machine are left out.', 200), locale: { type: 'string', enum: Object.keys(languages) } }, ['exerciseId']),
  },
  {
    name: 'get_workout_import_guide',
    description: 'Return the workout format (fields, allowed values, limits, muscle IDs, JSON example) accepted by queue_workout_draft. Call this before composing a draft.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'queue_workout_draft',
    description: 'Validate a workout routine (JSON or Markdown table using the Iron Muscle import schema) and enqueue it into the draft inbox without modifying existing workout history. Supports groups (superset, compound, giant) and machineBrand, which is matched with weightUnit and loadType to a machine in the active gym. Tell the user about unresolvedDetails. Call get_workout_import_guide first for the format.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        raw: { type: 'string', description: 'One workout session as a JSON object string (title, optional groups[] with id, type, restSeconds, and exercises[] with name, sets, reps, weight, weightUnit, restSeconds, machineBrand, loadType, groupId) or a Markdown table. Full format: get_workout_import_guide.' },
        source: { type: 'string', description: 'Optional caller label (e.g., pickle, muse, dot, assistant).' },
      },
      required: ['raw'],
    },
  },
];

export const DRAFT_STATUS_TOOL: McpToolDefinition = {
  name: 'get_draft_status',
  description: 'Check what the user did with a draft from queue_workout_draft: pending, applied (with appliedAt and the sessionId of the started workout), rejected, or expired after 14 days. Without draftId it returns the latest drafts.',
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: object({ draftId: string('draftId from queue_workout_draft.', 100) }),
};

export const MCP_RESOURCES: McpResourceDefinition[] = [
  {
    uri: 'iron://workouts/recent',
    name: 'Recent Workouts Export',
    description: 'Adaptive Markdown export of recent completed workout sessions.',
    mimeType: 'text/markdown',
  },
  {
    uri: 'iron://profile/gym',
    name: 'Gym Equipment Profile',
    description: 'Saved gym machine configurations, load types, and default weight units.',
    mimeType: 'application/json',
  },
  {
    uri: 'iron://routines/list',
    name: 'Saved Routines',
    description: 'Saved reusable Iron Muscle routines.',
    mimeType: 'application/json',
  },
  {
    uri: 'iron://schema/workout-import',
    name: 'Workout Import Schema & Guide',
    description: 'Official prompt specification and JSON example for generating valid Iron Muscle workout drafts.',
    mimeType: 'text/markdown',
  },
];

export const MCP_PROMPTS: McpPromptDefinition[] = [
  {
    name: 'plan_today_workout',
    description: 'Read recent workout history, gym profile, and import schema, then prepare and queue today’s workout draft.',
    arguments: [
      { name: 'goal', description: 'Optional session goal (e.g., hypertrophy, strength, recovery).', required: false },
      { name: 'focus', description: 'Optional target body parts or session label (e.g., W4D1 upper body).', required: false },
      { name: 'availableMinutes', description: 'Optional time budget in minutes.', required: false },
      { name: 'locale', description: 'Response language code (default: ko).', required: false },
    ],
  },
  {
    name: 'review_training_block',
    description: 'Analyze recent training volume, intensity (RPE), exercise variety, and recovery notes.',
    arguments: [
      { name: 'days', description: 'Number of recent days to review (default: 14).', required: false },
      { name: 'locale', description: 'Response language code (default: ko).', required: false },
    ],
  },
];

const TOOL_SCOPES: Record<string, McpScope | null> = {
  search_exercises: 'workouts:read',
  list_workouts: 'workouts:read',
  get_workout_detail: 'workouts:read',
  get_progress_summary: 'workouts:read',
  get_active_workout: 'workouts:read',
  get_gym_profile: 'profile:read',
  list_routines: 'profile:read',
  get_routine: 'profile:read',
  get_exercise_history: 'workouts:read',
  get_workout_import_guide: null,
  queue_workout_draft: 'routines:write',
  get_draft_status: 'routines:write',
  ...Object.fromEntries(RECORD_TOOLS.map(tool => [tool.name, tool.annotations?.readOnlyHint ? 'profile:read' as const : 'app:control' as const])),
  ...Object.fromEntries(WEBHOOK_TOOLS.map(tool => [tool.name, 'app:control' as const])),
  ...Object.fromEntries([...CONTROL_TOOLS, ...CONTROL_STATUS_TOOLS].map(tool => [tool.name, 'app:control' as const])),
};
const CONTROL_NAMES = new Set(CONTROL_TOOLS.map(tool => tool.name));
const RECORD_NAMES = new Set(RECORD_TOOLS.map(tool => tool.name));
/** Tools whose arguments are checked against their schema here. The app checks its own commands. */
const CHECKED = new Map([...MCP_TOOLS.filter(tool => tool.inputSchema.additionalProperties === false), DRAFT_STATUS_TOOL, ...RECORD_TOOLS, ...WEBHOOK_TOOLS].map(tool => [tool.name, tool.inputSchema]));

const RESOURCE_SCOPES: Record<string, McpScope | null> = {
  'iron://workouts/recent': 'workouts:read',
  'iron://profile/gym': 'profile:read',
  'iron://routines/list': 'profile:read',
  'iron://schema/workout-import': null,
};

function hasScope(context: McpContext, scope: McpScope | null | undefined): boolean {
  return !scope || !context.scopes || context.scopes.includes(scope);
}

function visibleTools(context: McpContext): McpToolDefinition[] {
  const { store } = context;
  const tools = [
    ...MCP_TOOLS,
    ...(store.draftStatus ? [DRAFT_STATUS_TOOL] : []),
    ...(store.records ? RECORD_TOOLS : []),
    ...(store.webhooks ? WEBHOOK_TOOLS : []),
    ...(store.runCommand ? [...CONTROL_TOOLS, ...CONTROL_STATUS_TOOLS] : []),
  ];
  return tools.filter(tool => hasScope(context, TOOL_SCOPES[tool.name])).map(tool => ({ ...tool, outputSchema: OUTPUT_SCHEMAS[tool.name] }));
}

function commandResult(command: AppCommand | null) {
  if (!command) return textResult({ error: 'Command not found' }, true);
  const { status, result, error, commandId, appOnline } = command;
  if (status === 'done') return textResult(result ?? { ok: true });
  if (status === 'failed') return textResult({ error }, true);
  if (status !== 'pending') return textResult({ commandId, status });
  return textResult({
    commandId, status, appOnline,
    message: appOnline
      ? 'The app has not answered yet. Check get_command_status before trying again.'
      : 'Iron Muscle is not open on the phone. This runs when the user opens the app within 2 hours. Tell the user, and do not send it again.',
  });
}

/** When the stored copy was made, so a client can tell the user how current the answer is. */
function dataAsOf(exportedAt: string): string | null {
  return Date.parse(exportedAt) > 0 ? exportedAt : null;
}

function requireScope(context: McpContext, scope: McpScope | null | undefined): void {
  if (!hasScope(context, scope)) {
    throw Object.assign(new Error(`Insufficient scope: ${scope} is required`), { code: -32003 });
  }
}

const GROUP_EXAMPLE = JSON.stringify({
  title: 'Back and biceps',
  groups: [{ id: 'biceps-compound', type: 'compound', restSeconds: 120 }],
  exercises: [
    { name: 'Lat Pulldown', exerciseId: 'lat-pulldown', machineBrand: 'NewTech (뉴텍)', weightUnit: 'kg', loadType: 'pin-loaded', sets: 3, reps: 10, weight: 50 },
    { name: 'Barbell Curl', groupId: 'biceps-compound', sets: 3, reps: 10, weight: 25 },
    { name: 'Hammer Curl', groupId: 'biceps-compound', sets: 3, reps: 12, weight: 10 },
  ],
}, null, 2);

function workoutImportGuide(): string {
  return [
    'Pass the final workout to `queue_workout_draft` as `raw` instead of printing a JSON code block. Skip questions the user has already answered.',
    buildAiRoutinePrompt(),
    `### Groups and machines\n\`\`\`json\n${GROUP_EXAMPLE}\n\`\`\`\nA round is one set of every exercise in the group. Copy brand, weightUnit, and loadType from get_gym_profile.`,
    `### Example JSON\n\`\`\`json\n${AI_ROUTINE_EXAMPLE}\n\`\`\``,
  ].join('\n\n');
}

function resolveLocale(value: unknown, fallback: Language = 'ko'): Language {
  if (typeof value === 'string' && value in languages) return value as Language;
  return fallback;
}

function resolveCatalog(customExercises: Exercise[]): Exercise[] {
  const seen = new Set<string>();
  const catalog: Exercise[] = [];
  for (const item of [...EXERCISES_DATABASE, ...customExercises]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    catalog.push(item);
  }
  return catalog;
}

function sortSessionsDesc(sessions: WorkoutSession[]): WorkoutSession[] {
  return [...sessions].sort((a, b) => `${b.date} ${b.startTime || ''}`.localeCompare(`${a.date} ${a.startTime || ''}`));
}

function localizedExerciseName(catalog: Exercise[], exerciseId: string, fallbackName: string | undefined, locale: Language): string {
  const found = catalog.find(item => item.id === exerciseId);
  if (found) return displayExercise(found, locale);
  return fallbackName || exerciseId;
}

function toKg(weight: number, unit?: string): number {
  return unit === 'lbs' ? weight / KG_TO_LBS : weight;
}

function rpcError(id: string | number | null, code: number, message: string, data?: unknown): JsonRpcErrorResponse {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

function textResult(data: unknown, isError = false) {
  return {
    content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }],
    // Clients that know outputSchema read this; the others read the text.
    ...(isError ? { isError: true } : { structuredContent: typeof data === 'object' && data !== null && !Array.isArray(data) ? data : { result: data } }),
  };
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

async function callTool(name: string, args: Record<string, unknown>, context: McpContext) {
  requireScope(context, TOOL_SCOPES[name]);
  const { store } = context;
  if (store.runCommand) {
    // The phone holds the live workout; the synced copy never includes it.
    if (CONTROL_NAMES.has(name) || name === 'get_active_workout') return commandResult(await store.runCommand(name, args));
    const id = typeof args.commandId === 'string' ? args.commandId : '';
    if (name === 'get_command_status' && store.getCommand) return commandResult(await store.getCommand(id));
    if (name === 'cancel_command' && store.cancelCommand) return commandResult(await store.cancelCommand(id));
  }
  if (name === 'get_workout_import_guide') return { ...textResult(workoutImportGuide()), structuredContent: { guide: workoutImportGuide() } };
  const schema = CHECKED.get(name);
  const problem = schema && problemWith(args, schema);
  if (problem) return textResult({ error: problem }, true);
  if (store.records && RECORD_NAMES.has(name)) {
    try { return textResult(await callRecordTool(name, args, store.records, () => store.loadBackup())); } catch (error) {
      const { toolError } = error as { toolError?: object };
      if (!toolError) throw error;
      return textResult(toolError, true);
    }
  }
  if (name === 'get_draft_status' && store.draftStatus) {
    const drafts = await store.draftStatus(args.draftId as string | undefined);
    if (args.draftId === undefined) return textResult({ count: drafts.length, drafts });
    return drafts.length ? textResult(drafts[0]) : textResult({ error: `Draft not found: ${args.draftId}` }, true);
  }
  if (store.webhooks) {
    if (name === 'register_webhook') {
      const events = args.events as string[] | undefined;
      try { return textResult(await store.webhooks.register(args.url as string, events?.length ? [...new Set(events)] : [...WEBHOOK_EVENTS])); } catch (error) { return textResult({ error: (error as Error).message }, true); }
    }
    if (name === 'list_webhooks') { const webhooks = await store.webhooks.list(); return textResult({ count: webhooks.length, webhooks }); }
    if (name === 'delete_webhook') return await store.webhooks.remove(args.webhookId as string) ? textResult({ deleted: args.webhookId }) : textResult({ error: 'Webhook not found' }, true);
  }

  const defaultLocale = context.defaultLocale || 'ko';
  const backup = await context.store.loadBackup();
  const catalog = resolveCatalog(backup.customExercises || []);

  switch (name) {
    case 'search_exercises': {
      const query = typeof args.query === 'string' ? args.query : '';
      const category = typeof args.category === 'string' ? (args.category as Category) : undefined;
      const muscle = typeof args.muscle === 'string' ? (args.muscle as MuscleTarget) : undefined;
      const equipment = typeof args.equipment === 'string' ? (args.equipment as EquipmentType) : undefined;
      const locale = resolveLocale(args.locale, defaultLocale);
      const limit = clampInt(args.limit, 20, 1, 50);

      const matches = catalog
        .filter(item => (!category || item.category === category || item.categories.includes(category)))
        .filter(item => (!muscle || item.primaryMuscles.includes(muscle) || item.secondaryMuscles.includes(muscle)))
        .filter(item => (!equipment || item.equipment === equipment))
        .filter(item => matchesExerciseSearch(item, query))
        .slice(0, limit)
        .map(item => ({
          id: item.id,
          name: displayExercise(item, locale),
          nameEn: item.nameEn,
          category: item.category,
          equipment: item.equipment,
          loadType: item.loadType,
          primaryMuscles: item.primaryMuscles,
          secondaryMuscles: item.secondaryMuscles,
        }));

      return textResult({ locale, count: matches.length, exercises: matches });
    }

    case 'list_workouts': {
      const from = typeof args.from === 'string' ? args.from : undefined;
      const to = typeof args.to === 'string' ? args.to : undefined;
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const programId = typeof args.programId === 'string' ? args.programId : undefined;
      const category = typeof args.category === 'string' ? (args.category as Category) : undefined;
      const limit = clampInt(args.limit, 20, 1, 100);

      const filtered = sortSessionsDesc(backup.sessions)
        .filter(session => (!from || session.date >= from))
        .filter(session => (!to || session.date <= to))
        .filter(session => (!programId || session.programId === programId))
        .filter(session => (!category || session.targetCategories?.includes(category)))
        .filter(session => {
          if (!query) return true;
          const haystack = `${session.title}\n${session.notes || ''}\n${session.sessionGoal || ''}`.toLowerCase();
          return haystack.includes(query);
        })
        .slice(0, limit)
        .map(session => {
          const summary = summarizeAdaptiveSession(session);
          return {
            id: session.id,
            title: session.title,
            date: session.date,
            completed: session.completed,
            durationSeconds: session.durationSeconds,
            programId: session.programId,
            programWeek: session.programWeek,
            trainingPhase: session.trainingPhase,
            exerciseCount: session.exercises.length,
            totalSets: summary.totalSets,
            totalVolumeKg: summary.totalVolume,
            averageRpe: summary.averageRpe,
          };
        });

      return textResult({ dataAsOf: dataAsOf(backup.exportedAt), count: filtered.length, workouts: filtered });
    }

    case 'get_workout_detail': {
      const sessionId = typeof args.sessionId === 'string' ? args.sessionId : '';
      if (!sessionId) return textResult({ error: 'sessionId is required' }, true);
      const locale = resolveLocale(args.locale, defaultLocale);
      const session =
        backup.sessions.find(item => item.id === sessionId) ||
        (backup.activeSession?.id === sessionId ? backup.activeSession : undefined);
      if (!session) return textResult({ error: `Workout session not found: ${sessionId}` }, true);

      return textResult({
        ...session,
        groups: describeGroups(session.exercises),
        exercises: session.exercises.map(exercise => ({
          ...exercise,
          displayName: localizedExerciseName(catalog, exercise.exerciseId, exercise.exerciseName, locale),
        })),
        summary: summarizeAdaptiveSession(session),
        ...(store.records ? { feedback: await store.records.get('feedback', session.id) } : {}),
      });
    }

    case 'get_progress_summary': {
      const exerciseId = typeof args.exerciseId === 'string' ? args.exerciseId.trim() : undefined;
      const locale = resolveLocale(args.locale, defaultLocale);
      const limit = clampInt(args.limit, 12, 1, 60);
      const completedSessions = sortSessionsDesc(backup.sessions.filter(session => session.completed));

      if (exerciseId) {
        const history: Array<{
          sessionId: string;
          date: string;
          title: string;
          sets: number;
          totalVolumeKg: number;
          bestWeightKg: number;
          bestReps: number;
          estimated1RmKg: number;
        }> = [];

        for (const session of completedSessions) {
          const matchingExercises = session.exercises.filter(ex => ex.exerciseId === exerciseId);
          if (!matchingExercises.length) continue;

          let sets = 0;
          let totalVolumeKg = 0;
          let bestWeightKg = 0;
          let bestReps = 0;
          let estimated1RmKg = 0;

          for (const exercise of matchingExercises) {
            const unit = exercise.weightUnit || session.weightUnit || 'kg';
            for (const set of exercise.sets) {
              if (!set.completed || set.reps <= 0) continue;
              const weightKg = toKg(Math.max(0, set.weight), unit);
              sets += 1;
              totalVolumeKg += weightKg * set.reps;
              const e1rm = calculate1RM(weightKg, set.reps, set.rpe ?? null);
              if (e1rm > estimated1RmKg) estimated1RmKg = e1rm;
              if (weightKg > bestWeightKg || (weightKg === bestWeightKg && set.reps > bestReps)) {
                bestWeightKg = Math.round(weightKg * 10) / 10;
                bestReps = set.reps;
              }
            }
          }

          if (sets > 0) {
            history.push({
              sessionId: session.id,
              date: session.date,
              title: session.title,
              sets,
              totalVolumeKg: Math.round(totalVolumeKg),
              bestWeightKg,
              bestReps,
              estimated1RmKg,
            });
          }
          if (history.length >= limit) break;
        }

        return textResult({
          dataAsOf: dataAsOf(backup.exportedAt),
          exerciseId,
          displayName: localizedExerciseName(catalog, exerciseId, undefined, locale),
          sessions: history,
        });
      }

      const recent = completedSessions.slice(0, limit).map(session => {
        const summary = summarizeAdaptiveSession(session);
        return {
          sessionId: session.id,
          date: session.date,
          title: session.title,
          totalSets: summary.totalSets,
          workingSets: summary.workingSets,
          totalVolumeKg: summary.totalVolume,
          averageRpe: summary.averageRpe,
          muscleWorkingSets: summary.muscleWorkingSets,
        };
      });
      const totalVolumeKg = recent.reduce((sum, item) => sum + item.totalVolumeKg, 0);
      return textResult({
        dataAsOf: dataAsOf(backup.exportedAt),
        sessionCount: recent.length,
        totalVolumeKg,
        sessions: recent,
      });
    }

    case 'get_active_workout': {
      const locale = resolveLocale(args.locale, defaultLocale);
      if (!backup.activeSession) return textResult({ activeSession: null });
      const activeSession = {
        ...backup.activeSession,
        groups: describeGroups(backup.activeSession.exercises),
        exercises: backup.activeSession.exercises.map(exercise => ({
          ...exercise,
          displayName: localizedExerciseName(catalog, exercise.exerciseId, exercise.exerciseName, locale),
        })),
      };
      return textResult({ activeSession: args.summary === true ? summarizeActive(activeSession) : activeSession });
    }

    case 'get_gym_profile': {
      return textResult({ gymProfile: backup.gymProfile || null });
    }

    case 'list_routines': {
      return textResult({ count: backup.routines?.length || 0, routines: (backup.routines || []).map(describeRoutine) });
    }

    case 'get_routine': {
      const routine = backup.routines?.find(item => item.id === args.routineId);
      return routine ? textResult({ dataAsOf: dataAsOf(backup.exportedAt), routine: describeRoutine(routine) }) : textResult({ error: `Routine not found: ${args.routineId}` }, true);
    }

    case 'get_exercise_history': {
      const exerciseId = args.exerciseId as string;
      const history = exerciseHistory(sortSessionsDesc(backup.sessions.filter(session => session.completed)), exerciseId, clampInt(args.limit, 10, 1, 50), args.machineBrand as string | undefined, args.machineConfigId as string | undefined);
      if (!history.machines.length && !catalog.some(item => item.id === exerciseId)) return textResult({ error: `Unknown exerciseId: ${exerciseId}. Use search_exercises.` }, true);
      return textResult({ dataAsOf: dataAsOf(backup.exportedAt), exerciseId, displayName: localizedExerciseName(catalog, exerciseId, undefined, resolveLocale(args.locale, defaultLocale)), machineBrand: args.machineBrand, machineConfigId: args.machineConfigId, ...history });
    }

    case 'queue_workout_draft': {
      const raw = typeof args.raw === 'string' ? args.raw : '';
      const source = typeof args.source === 'string' && args.source.trim() ? args.source.trim() : 'mcp';
      if (!raw.trim()) return textResult({ error: 'raw workout JSON or Markdown is required' }, true);

      try {
        const { draft: parsed, issues } = matchMachines(parseImportedWorkout(raw, catalog), backup.gymProfile, catalog);
        const draft: WorkoutDraftRecord = {
          id: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
          source,
          status: 'pending',
          workout: parsed,
        };
        const saved = await context.store.queueDraft(draft);
        const unknown = parsed.exercises.flatMap((item, index) => item.exerciseId ? [] : [{ index, name: item.sourceName, reason: 'exercise_not_found', message: 'No single catalog exercise has this name or id. The user has to choose one in the app. Use exerciseId from search_exercises.' }]);
        return textResult({
          queued: true,
          draftId: saved.id,
          status: saved.status,
          title: saved.workout.title,
          exerciseCount: saved.workout.exercises.length,
          groupCount: saved.workout.groups?.length || 0,
          // Plain names keep their earlier meaning; machine problems were not reported before.
          unresolvedExercises: [...unknown.map(item => item.name), ...issues.map(item => `${item.name}: ${item.message}`)],
          unresolvedDetails: [...unknown, ...issues].sort((a, b) => a.index - b.index),
          ignoredFields: saved.workout.ignoredFields || [],
        });
      } catch (error) {
        return textResult(
          { error: error instanceof Error ? error.message : 'Invalid workout routine payload' },
          true
        );
      }
    }

    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32601 });
  }
}

async function readResource(uri: string, context: McpContext) {
  requireScope(context, RESOURCE_SCOPES[uri]);
  const defaultLocale = context.defaultLocale || 'ko';
  const backup = await context.store.loadBackup();

  switch (uri) {
    case 'iron://workouts/recent': {
      const recent = sortSessionsDesc(backup.sessions.filter(s => s.completed)).slice(0, 10);
      const markdown = adaptiveExport(recent, defaultLocale, backup.sessions);
      return {
        contents: [{ uri, mimeType: 'text/markdown', text: markdown }],
      };
    }
    case 'iron://profile/gym': {
      return {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(backup.gymProfile || null, null, 2) }],
      };
    }
    case 'iron://routines/list': {
      return {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(backup.routines || [], null, 2) }],
      };
    }
    case 'iron://schema/workout-import': {
      return {
        contents: [{ uri, mimeType: 'text/markdown', text: workoutImportGuide() }],
      };
    }
    default:
      throw Object.assign(new Error(`Unknown resource: ${uri}`), { code: -32002 });
  }
}

function getPrompt(name: string, args: Record<string, unknown>, context: McpContext) {
  const locale = resolveLocale(args.locale, context.defaultLocale || 'ko');
  switch (name) {
    case 'plan_today_workout': {
      const goal = typeof args.goal === 'string' && args.goal.trim() ? args.goal.trim() : 'balanced progression';
      const focus = typeof args.focus === 'string' && args.focus.trim() ? args.focus.trim() : 'next appropriate session';
      const minutes = typeof args.availableMinutes === 'string' && args.availableMinutes.trim() ? args.availableMinutes.trim() : '60';
      return {
        description: 'Plan today’s workout using recent history and queue it as a draft.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Respond in locale "${locale}".`,
                `1. Read recent workouts via \`list_workouts\` or resource \`iron://workouts/recent\`.`,
                `2. Read available machines via \`get_gym_profile\` and the draft format via \`get_workout_import_guide\`.`,
                `3. Design a single workout session for focus="${focus}", goal="${goal}", availableMinutes=${minutes}. Set machineBrand, weightUnit, and loadType together only for machines in the gym profile or named by the user; never guess a brand. Do NOT invent exerciseId values unless verified via \`search_exercises\`.`,
                `4. Call \`queue_workout_draft\` with valid JSON so the user can preview and start it inside Iron Muscle.`,
              ].join('\n'),
            },
          },
        ],
      };
    }
    case 'review_training_block': {
      const days = typeof args.days === 'string' && args.days.trim() ? args.days.trim() : '14';
      return {
        description: 'Review recent training block volume, intensity, and balance.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Respond in locale "${locale}".`,
                `Analyze the last ${days} days of completed workouts using \`list_workouts\`, \`get_progress_summary\`, and \`iron://workouts/recent\`. If available, also read \`get_daily_condition\` and \`get_body_composition_trend\`.`,
                `Summarize total volume, muscle group distribution, RPE trends, potential fatigue signals, and practical recommendations for the next session.`,
              ].join('\n'),
            },
          },
        ],
      };
    }
    default:
      throw Object.assign(new Error(`Unknown prompt: ${name}`), { code: -32602 });
  }
}

export async function handleMcpRequest(
  request: JsonRpcRequest,
  context: McpContext
): Promise<JsonRpcResponse | null> {
  const id = request?.id ?? null;

  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    return rpcError(id, -32600, 'Invalid JSON-RPC request');
  }

  // Notifications have no id and expect no response.
  if (request.method.startsWith('notifications/')) {
    return null;
  }

  const params = request.params && typeof request.params === 'object' ? request.params : {};

  try {
    switch (request.method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: typeof params.protocolVersion === 'string' && params.protocolVersion >= MCP_STRUCTURED_VERSION ? MCP_STRUCTURED_VERSION : MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: {},
              resources: {},
              prompts: {},
            },
            serverInfo: {
              name: context.serverName || DEFAULT_SERVER_NAME,
              version: context.serverVersion || DEFAULT_SERVER_VERSION,
            },
          },
        };

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: visibleTools(context) } };

      case 'tools/call': {
        const toolName = typeof params.name === 'string' ? params.name : '';
        const toolArgs = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
        if (!toolName) return rpcError(id, -32602, 'Tool name is required');
        const result = await callTool(toolName, toolArgs, context);
        return { jsonrpc: '2.0', id, result };
      }

      case 'resources/list':
        return { jsonrpc: '2.0', id, result: { resources: MCP_RESOURCES.filter(resource => hasScope(context, RESOURCE_SCOPES[resource.uri])) } };

      case 'resources/read': {
        const uri = typeof params.uri === 'string' ? params.uri : '';
        if (!uri) return rpcError(id, -32602, 'Resource uri is required');
        const result = await readResource(uri, context);
        return { jsonrpc: '2.0', id, result };
      }

      case 'prompts/list':
        return { jsonrpc: '2.0', id, result: { prompts: MCP_PROMPTS } };

      case 'prompts/get': {
        const promptName = typeof params.name === 'string' ? params.name : '';
        const promptArgs = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
        if (!promptName) return rpcError(id, -32602, 'Prompt name is required');
        const result = getPrompt(promptName, promptArgs, context);
        return { jsonrpc: '2.0', id, result };
      }

      default:
        return rpcError(id, -32601, `Method not found: ${request.method}`);
    }
  } catch (error) {
    const code = typeof (error as { code?: unknown })?.code === 'number' ? (error as { code: number }).code : -32603;
    const message = error instanceof Error ? error.message : 'Internal server error';
    return rpcError(id, code, message);
  }
}
