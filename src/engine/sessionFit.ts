/**
 * Ajustar las sesiones a los minutos que tienes, con tu ritmo real. Determinista.
 *
 * El ritmo son los minutos por serie de tus últimos entrenos (descansos y calentamiento incluidos). Si con ese
 * ritmo a las próximas sesiones les sobra tiempo, se rellenan: primero una serie más en los compuestos (hasta 4),
 * luego un accesorio de un músculo que falte y después series de accesorios (hasta 4). Nunca se quita nada ni se
 * toca la descarga; las cargas no cambian.
 */
import { accessoryRepRange, estimateE1rm, isExerciseAvailable, targetLoad } from "./generator";
import type { GeneratorInput } from "./generator";
import type {
  Exercise,
  Mesocycle,
  MovementPattern,
  PlannedExercise,
  PlannedSession,
  WorkoutLog,
} from "@/types";

/** Entrenos recientes que cuentan para el ritmo y mínimo necesario. */
const PACE_SAMPLES = 6;
const PACE_MIN_SAMPLES = 3;
/** Margen para no ir justo de tiempo. */
export const FIT_MARGIN_MIN = 5;
/** Por debajo de esto no merece la pena cambiar el plan. */
const MIN_EXTRA_SETS = 2;
const MAX_SETS = 4;
const MAX_EXERCISES = 6;
const ADDED_SETS = 3;
/** Accesorios que se pueden añadir, por prioridad. */
const ACCESSORY_PATTERNS: MovementPattern[] = [
  "biceps",
  "triceps",
  "hombro-accesorio",
  "pierna-accesorio",
];

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/**
 * Minutos por serie (mediana de los últimos entrenos normales). null si aún no hay datos suficientes. Se descartan
 * descargas y duraciones sin sentido (se olvidó cerrar el entreno, sesiones casi vacías).
 */
export function minutesPerSet(
  logs: (Pick<WorkoutLog, "completedAt" | "durationSeconds" | "deload"> & {
    exercises: { sets: unknown[] }[];
  })[],
): number | null {
  const samples = [...logs]
    .filter((l) => !l.deload)
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
    .map((l) => ({
      minutes: l.durationSeconds / 60,
      sets: l.exercises.reduce((acc, e) => acc + e.sets.length, 0),
    }))
    .filter((s) => s.sets >= 6 && s.minutes >= 15 && s.minutes <= 150)
    .slice(0, PACE_SAMPLES)
    .map((s) => s.minutes / s.sets);
  return samples.length >= PACE_MIN_SAMPLES ? median(samples) : null;
}

/** Series que caben en `sessionMinutes` a ese ritmo. */
export function setsCapacity(sessionMinutes: number, pace: number): number {
  return Math.floor((sessionMinutes - FIT_MARGIN_MIN) / pace);
}

const totalSets = (session: PlannedSession) =>
  session.exercises.reduce((acc, e) => acc + e.sets, 0);

export interface FitContext {
  catalog: Exercise[];
  input: GeneratorInput;
  knownE1rm?: Record<string, number>;
}

/** Rellena una sesión hasta `capacity` series. Devuelve la misma si no cabe nada o no hay qué añadir. */
export function fillSession(
  session: PlannedSession,
  capacity: number,
  goal: Mesocycle["goal"],
  ctx: FitContext,
): PlannedSession {
  const byId = (id: string) => ctx.catalog.find((e) => e.id === id);
  let room = capacity - totalSets(session);
  if (room < MIN_EXTRA_SETS) return session;
  const exercises = session.exercises.map((pe) => ({ ...pe }));
  const muscles = new Set(session.muscles);

  const addSets = (compound: boolean) => {
    for (const pe of exercises) {
      if (room <= 0) return;
      if ((byId(pe.exerciseId)?.compound ?? false) !== compound || pe.sets >= MAX_SETS) continue;
      pe.sets++;
      room--;
    }
  };
  const addAccessory = () => {
    if (exercises.length >= MAX_EXERCISES || room < ADDED_SETS) return;
    const present = new Set(exercises.map((pe) => byId(pe.exerciseId)?.pattern));
    for (const pattern of ACCESSORY_PATTERNS) {
      if (present.has(pattern)) continue;
      const exercise = ctx.catalog.find(
        (e) => e.pattern === pattern && isExerciseAvailable(e, ctx.input.equipment),
      );
      if (!exercise) continue;
      const accessory = exercises.find((pe) => !byId(pe.exerciseId)?.compound);
      const repRange = accessory?.repRange ?? accessoryRepRange(goal);
      const targetRir = accessory?.targetRir ?? Math.max(...exercises.map((pe) => pe.targetRir), 1);
      exercises.push({
        exerciseId: exercise.id,
        sets: ADDED_SETS,
        repRange,
        targetRir,
        targetKg: targetLoad(
          estimateE1rm(exercise, ctx.input, ctx.knownE1rm),
          repRange,
          targetRir,
          exercise,
        ),
        lastSessionText: "Añadido para aprovechar tu tiempo",
      });
      muscles.add(exercise.muscle);
      room -= ADDED_SETS;
      return;
    }
  };

  // Hasta 4 series en compuestos (una por vuelta), un accesorio nuevo y luego series de accesorios.
  for (let i = 0; i < MAX_SETS; i++) addSets(true);
  addAccessory();
  for (let i = 0; i < MAX_SETS; i++) addSets(false);

  const added = exercises.reduce((acc, pe) => acc + pe.sets, 0) - totalSets(session);
  if (added === 0) return session;
  return { ...session, exercises, muscles: [...muscles] };
}

export interface FitResult {
  mesocycle: Mesocycle;
  /** Series añadidas en total y por sesión (la próxima). */
  addedSets: number;
  nextSessionSets: number;
  /** Minutos estimados de la próxima sesión con tu ritmo. */
  nextSessionMinutes: number;
}

/**
 * Ajusta las sesiones posteriores a `fromSessionId` (todas si es null; nunca la descarga) a `sessionMinutes` con
 * el ritmo `pace`. null si no hay nada que cambiar.
 */
export function fitMesocycleToTime(
  mesocycle: Mesocycle,
  fromSessionId: string | null,
  sessionMinutes: number,
  pace: number,
  ctx: FitContext,
): FitResult | null {
  const capacity = setsCapacity(sessionMinutes, pace);
  let started = fromSessionId === null;
  let addedSets = 0;
  let next: PlannedSession | null = null;
  const weeks = mesocycle.weeks.map((week) => ({
    ...week,
    sessions: week.sessions.map((session) => {
      if (!started) {
        if (session.id === fromSessionId) started = true;
        return session;
      }
      const filled =
        week.phase === "Descarga" ? session : fillSession(session, capacity, mesocycle.goal, ctx);
      const sets = totalSets(filled);
      addedSets += sets - totalSets(session);
      const withTime = { ...filled, estimatedMinutes: Math.round(sets * pace) };
      if (week.phase !== "Descarga") next ??= withTime;
      return withTime;
    }),
  }));
  if (addedSets === 0 || !next) return null;
  const first = next as PlannedSession;
  return {
    mesocycle: { ...mesocycle, weeks },
    addedSets,
    nextSessionSets: totalSets(first),
    nextSessionMinutes: first.estimatedMinutes,
  };
}
