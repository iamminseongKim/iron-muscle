import type { WorkoutBackup } from '../utils/backup';
import { dateText, flag, integer, list, number, object, oneOf, string, type Schema } from './schema';
import type { McpStore, McpToolDefinition, RecordKind } from './types';

/**
 * Body composition, daily condition, and post-workout feedback. AI apps write them, and they live only on
 * the server: the phone does not have to be on, and the app's own backup does not contain them.
 */
const LIMBS = ['leftArm', 'rightArm', 'trunk', 'leftLeg', 'rightLeg'];
const segments = (what: string) => object(Object.fromEntries(LIMBS.map(limb => [limb, number('kg', 0, 200)])), [], `${what} by body part in kg. Left and right are the user's own.`);
const note = string('Free note.', 2000);
const pains = (description: string) => list(object({ area: string('Body part, e.g. left shoulder.', 100), intensity: integer('0 none, 10 worst', 0, 10) }, ['area']), description, 20);

const MEASUREMENTS: Record<string, Schema> = {
  weightKg: number('Body weight in kg.', 1, 500),
  skeletalMuscleKg: number('Skeletal muscle mass in kg.', 0, 200),
  bodyFatKg: number('Body fat mass in kg.', 0, 400),
  bodyFatPercent: number('Body fat percentage.', 0, 100),
  bmi: number('BMI.', 5, 150),
  basalMetabolicRateKcal: number('Basal metabolic rate in kcal.', 200, 10000),
  visceralFatLevel: number('Visceral fat level.', 0, 100),
  segmentalMuscleKg: segments('Lean or muscle mass'),
  segmentalFatKg: segments('Fat mass'),
};
const FAILURE = ['NONE', 'STRENGTH', 'TECHNIQUE', 'BREATHING', 'PAIN', 'OTHER'];
const feedbackFields = {
  note,
  stimulus: integer('How well the target muscles were worked. 1 poor, 5 excellent.', 1, 5),
  failureTypes: list(oneOf(FAILURE, 'What ended the hard sets.'), 'What ended the hard sets. More than one is allowed.', FAILURE.length),
  pain: pains('Pain during or after.'),
};

function tool(readOnly: boolean, name: string, description: string, inputSchema: Schema, destructive = false): McpToolDefinition {
  return { name, description, annotations: { readOnlyHint: readOnly, destructiveHint: destructive, idempotentHint: true, openWorldHint: false }, inputSchema };
}

export const RECORD_TOOLS: McpToolDefinition[] = [
  tool(false, 'save_body_composition', 'Save one body composition result, for example read from an InBody sheet the user sent as a photo. Copy printed values only, convert lb to kg, and leave out what is unreadable. Show the user the values, and check any warnings in the result with them.', object({
    date: dateText('Measurement date'), ...MEASUREMENTS, note, overwrite: flag('Replace the record of the same date. Default false: an existing record is returned as an error and kept.'),
  }, ['date']), true),
  tool(true, 'list_body_composition', 'List saved body composition results, newest first.', object({
    from: dateText('First date, inclusive'), to: dateText('Last date, inclusive'), limit: integer('Most records to return.', 1, 100, 20),
  })),
  tool(true, 'get_body_composition_trend', 'Change in weight, skeletal muscle, and body fat over the most recent results.', object({ count: integer('Number of recent results.', 2, 50, 5) })),
  tool(false, 'save_daily_condition', 'Save how the user feels on a day. Send only what the user said. Another call for the same day adds to it.', object({
    date: dateText('Day'), sleepHours: number('Hours slept.', 0, 24), sleepQuality: integer('1 poor, 5 excellent', 1, 5), fatigue: integer('1 fresh, 10 exhausted', 1, 10),
    soreness: list(object({ area: string('Muscle or body part.', 100), level: integer('1 slight, 10 severe', 1, 10) }, ['area']), 'Muscle soreness by body part. Replaces the earlier list of that day; an empty list means none.', 20),
    jointPain: pains('Joint pain by body part. Replaces the earlier list of that day; an empty list means none.'), headache: flag('Has a headache.'), note,
    mode: oneOf(['merge', 'replace'], 'merge (default) keeps the fields that are not sent. replace drops them.'),
  }, ['date'])),
  tool(true, 'get_daily_condition', 'Read the saved condition of one date, or of recent days, newest first.', object({ date: dateText('One day'), days: integer('Recent days, ignored when date is given.', 1, 90, 7) })),
  tool(false, 'save_session_feedback', 'Save what the user answered about a finished workout. RPE and tempo are recorded during the workout, so ask about the rest afterwards and only what matters. For a note on one exercise, send exercises: [{ exerciseItemId, note }]. Correct recorded sets with update_set, and use update_exercise notes while the workout is still in progress.', object({
    sessionId: string('Finished workout id from list_workouts.', 200), ...feedbackFields, conditionNote: string('Anything unusual about the user’s condition.', 2000),
    exercises: list(object({ exerciseItemId: string('exercises[].id from get_workout_detail, not the catalog exerciseId.', 200), ...feedbackFields }, ['exerciseItemId']), 'Feedback per exercise.', 50),
    mode: oneOf(['merge', 'replace'], 'merge (default) keeps earlier feedback that is not sent again. replace discards it.'),
  }, ['sessionId'])),
];

type Entry = Record<string, any>;
const fail = (message: string, extra?: object): never => { throw Object.assign(new Error(message), { toolError: { error: message, ...extra } }); };
const round = (value: number) => Math.round(value * 100) / 100;
const without = (value: Entry, ...keys: string[]) => Object.fromEntries(Object.entries(value).filter(([key, item]) => !keys.includes(key) && item !== undefined));
/** The user can be up to 14 hours ahead of UTC. */
const latestToday = () => new Date(Date.now() + 14 * 3600_000).toISOString().slice(0, 10);
const daysBefore = (date: string, days: number) => new Date(Date.parse(date) - days * 86400_000).toISOString().slice(0, 10);
function notFuture(date: string) { if (date > latestToday()) fail('date cannot be in the future'); }

/** Misread digits are the usual mistake with photos, and the printed values can check each other. */
function warnings({ weightKg, bodyFatKg, bodyFatPercent, skeletalMuscleKg }: Entry): string[] {
  const found: string[] = [];
  if (weightKg && bodyFatKg !== undefined && bodyFatPercent !== undefined && Math.abs(bodyFatKg / weightKg * 100 - bodyFatPercent) > 1) {
    found.push(`bodyFatKg / weightKg is ${round(bodyFatKg / weightKg * 100)}%, but bodyFatPercent is ${bodyFatPercent}%.`);
  }
  if (weightKg && (skeletalMuscleKg || 0) + (bodyFatKg || 0) > weightKg) found.push('Skeletal muscle and body fat add up to more than the body weight.');
  return found;
}

export async function callRecordTool(name: string, args: Entry, records: NonNullable<McpStore['records']>, loadBackup: () => Promise<WorkoutBackup>): Promise<object> {
  const now = new Date().toISOString();
  const merge = async (kind: RecordKind, key: string, next: Entry) => {
    const previous = args.mode === 'replace' ? null : await records.get(kind, key);
    return { ...previous, ...next, updatedAt: now };
  };

  switch (name) {
    case 'save_body_composition': {
      notFuture(args.date);
      if (!Object.keys(MEASUREMENTS).some(key => args[key] !== undefined)) fail('Send at least one measurement.');
      const record = { ...without(args, 'overwrite'), updatedAt: now };
      const existing = await records.get('body', args.date);
      if (existing && args.overwrite !== true) fail('A record of this date already exists. Ask the user, then send overwrite: true to replace it.', { existing });
      await records.put('body', args.date, record);
      return { saved: true, replaced: Boolean(existing), record, warnings: warnings(args) };
    }
    case 'list_body_composition': {
      const found = await records.list('body', { from: args.from, to: args.to, limit: args.limit ?? 20 });
      return { count: found.length, records: found };
    }
    case 'get_body_composition_trend': {
      const points = (await records.list('body', { limit: args.count ?? 5 })).reverse();
      const change = (key: string) => {
        const values = points.filter(point => typeof point[key] === 'number');
        if (values.length < 2) return null;
        const [first, last, previous] = [values[0], values[values.length - 1], values[values.length - 2]];
        return { from: { date: first.date, value: first[key] }, to: { date: last.date, value: last[key] }, change: round(last[key] - first[key]), changeSincePrevious: round(last[key] - previous[key]) };
      };
      const keys = ['weightKg', 'skeletalMuscleKg', 'bodyFatKg', 'bodyFatPercent'];
      return { count: points.length, changes: Object.fromEntries(keys.map(key => [key, change(key)])), points: points.map(point => ({ date: point.date, ...Object.fromEntries(keys.map(key => [key, point[key] ?? null])) })) };
    }
    case 'save_daily_condition': {
      notFuture(args.date);
      const next = without(args, 'mode');
      if (Object.keys(next).length < 2) fail('Send at least one field besides date.');
      const condition = await merge('condition', args.date, next);
      await records.put('condition', args.date, condition);
      return { saved: true, condition };
    }
    case 'get_daily_condition': {
      if (args.date) return { condition: await records.get('condition', args.date) };
      const days = args.days ?? 7;
      const conditions = await records.list('condition', { from: daysBefore(new Date().toISOString().slice(0, 10), days - 1), limit: days + 1 });
      return { count: conditions.length, conditions };
    }
    case 'save_session_feedback': {
      const session = (await loadBackup()).sessions.find(item => item.id === args.sessionId)
        || fail(`Workout session not found: ${args.sessionId}. A workout is available once it is finished and the app has synced.`);
      const next = without(args, 'mode');
      if (Object.keys(next).length < 2) fail('Send at least one field besides sessionId.');
      const sent: Entry[] = args.exercises || [];
      const unknown = sent.find(item => !session.exercises.some(exercise => exercise.id === item.exerciseItemId));
      if (unknown) fail(`Exercise not found in this workout: ${unknown.exerciseItemId}. Use exercises[].id from get_workout_detail.`);
      const feedback: Entry = await merge('feedback', args.sessionId, without(next, 'exercises'));
      const exercises = new Map<string, Entry>((feedback.exercises || []).map((item: Entry) => [item.exerciseItemId, item]));
      for (const item of sent) exercises.set(item.exerciseItemId, { ...exercises.get(item.exerciseItemId), ...item });
      if (exercises.size) feedback.exercises = [...exercises.values()];
      await records.put('feedback', args.sessionId, feedback);
      return { saved: true, feedback };
    }
    default:
      return fail(`Unknown tool: ${name}`);
  }
}
