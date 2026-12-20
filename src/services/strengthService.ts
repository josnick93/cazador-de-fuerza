import { EXERCISE_CATALOG, MAIN_LIFTS } from "@/data/exercises";
import { EXERCISE_GUIDES, GUIDE_IMAGES_CREDIT } from "@/data/exerciseGuides";
import { DEFAULT_PROFILE } from "@/data/defaultProfile";
import {
  accessoryRepRange,
  estimateE1rm,
  generateMesocycle,
  isExerciseAvailable,
  targetLoad,
} from "@/engine/generator";
import { allSets, bestE1rm, formatSet, relativeDayLabel, weeklyBestE1rm } from "@/engine/history";
import { detectPlateau } from "@/engine/plateau";
import {
  applyDoubleProgression,
  extraTopRepsFor,
  incrementFor,
  applyProgressionToMesocycle,
  snapProgression,
  type PerformedSet,
} from "@/engine/progression";
import {
  LOAD_FORMAT,
  isDumbbell,
  loadStep,
  loadUnit,
  logIsCurrent,
  migrateLogLoads,
  migrateMesocycleLoads,
  roundLoad,
} from "@/engine/loads";
import {
  applyPlateauBreak,
  blockBestE1rm,
  exerciseExposures,
  nextBreakKind,
  stalledSessions,
} from "@/engine/plateauBreak";
import { weeklyGoal, weeklyGoalMessage, type WeeklyGoal } from "@/engine/weeklyGoal";
import { fitMesocycleToTime, minutesPerSet } from "@/engine/sessionFit";
import { addXp, sessionXp } from "@/engine/xp";
import { findAlternatives, substitutePlannedExercise } from "@/engine/substitution";
import { sessionWarmups, type WarmupSet } from "@/engine/warmup";
import { barKgFor, plateLoad, type PlateLoad } from "@/engine/plates";
import {
  computeVerdict,
  fallbackMacroGoal,
  nutritionWeeks,
  strengthTrend,
  type Verdict,
} from "@/engine/verdict";
import { getCachedNutrition } from "@/services/nutritionService";
import {
  clearWorkoutDraft,
  saveWorkoutDraft,
  type WorkoutDraft,
} from "@/services/workoutDraftService";
import { applyPlanChanges, type PlanAdjustResult } from "@/engine/planAdjust";
import type { PlanProposal, PlanSessionSummary } from "@/lib/planApi";
import { uniqueId } from "@/lib/id";
import { STORAGE_KEYS, readJson, removeKey, writeJson } from "@/services/storage";
import { EPOCH, markDirty, resetSyncMeta } from "@/services/syncService";
import type {
  Equipment,
  ExerciseGuide,
  Exercise,
  GeneratedWeek,
  LiftId,
  LoggedExercise,
  LoggedSet,
  Mesocycle,
  MesocycleWeek,
  MuscleGroup,
  PersonalRecord,
  PlannedExercise,
  PlateauBreakKind,
  PlannedSession,
  ProgressionNote,
  StagnationAlert,
  UserProfile,
  WeeklyE1rmPoint,
  WeeklyNutritionPoint,
  WeightUnit,
  WorkoutLog,
  WorkoutPlan,
  WorkoutSummary,
} from "@/types";

import { calculateE1rm } from "@/engine/e1rm";

export { calculateE1rm };

export function formatWeight(kg: number, unit: WeightUnit): string {
  const value = unit === "lb" ? Math.round(kg * 2.20462 * 2) / 2 : Math.round(kg * 10) / 10;
  return `${value.toString().replace(".", ",")} ${unit}`;
}

/** Como formatWeight, pero con mancuernas indica que es el peso de cada una («20 kg/mancuerna»). */
export function formatLoad(kg: number, unit: WeightUnit, exercise: Exercise | undefined): string {
  return isDumbbell(exercise) ? `${formatWeight(kg, unit)}/mancuerna` : formatWeight(kg, unit);
}

/** Unidad del selector de peso del ejercicio y su paso (mancuernas de 2 en 2). */
export function getLoadInput(exerciseId: string, unit: WeightUnit) {
  const exercise = getExerciseById(exerciseId);
  const stepKg = loadStep(exercise);
  return {
    label: loadUnit(exercise, unit),
    stepKg,
    stepText: `${String(stepKg).replace(".", ",")} kg`,
  };
}

/**
 * Los datos migrados al formato de cargas actual se marcan pendientes de subir con la marca de tiempo que ya
 * tenían (+1 ms): así no pisan una versión más nueva que haya en la nube (si la hay, gana y se migra al bajarla).
 */
const MIGRATION_STAMP = new Date(Date.parse(EPOCH) + 1).toISOString();

// ── Perfil ──────────────────────────────────────────────────────────────────

export function getDefaultProfile(): UserProfile {
  return { ...DEFAULT_PROFILE, initial1RM: { ...DEFAULT_PROFILE.initial1RM } };
}

export function getUserProfile(): UserProfile {
  const saved = readJson<Partial<UserProfile> | null>(STORAGE_KEYS.profile, null);
  return saved ? { ...getDefaultProfile(), ...saved } : getDefaultProfile();
}

export function saveUserProfile(profile: UserProfile): void {
  writeJson(STORAGE_KEYS.profile, profile);
  markDirty("profile", "me");
}

// ── Ejercicios ──────────────────────────────────────────────────────────────

export function getAllExercises(): Exercise[] {
  return EXERCISE_CATALOG;
}

export function getExerciseById(exerciseId: string): Exercise | undefined {
  return EXERCISE_CATALOG.find((ex) => ex.id === exerciseId);
}

export function getExercisesByMuscle(muscle: MuscleGroup): Exercise[] {
  return EXERCISE_CATALOG.filter((ex) => ex.muscle === muscle);
}

export function getMainLifts() {
  return MAIN_LIFTS;
}

function liftExerciseId(liftId: LiftId): string | undefined {
  return EXERCISE_CATALOG.find((ex) => ex.liftId === liftId)?.id;
}

/** Alternativas al ejercicio (mismo músculo) según el equipamiento del perfil. */
export function getAlternatives(exerciseId: string): Exercise[] {
  const current = getExerciseById(exerciseId);
  return current ? findAlternatives(current, EXERCISE_CATALOG, getUserProfile().equipment) : [];
}

export function getExerciseGuide(exerciseId: string): ExerciseGuide | null {
  const content = EXERCISE_GUIDES[exerciseId];
  if (!content) return null;
  const { source, summary, steps, tips, mistakes } = content;
  return {
    exerciseId,
    summary,
    steps,
    tips,
    mistakes,
    images: source ? [0, 1].map((i) => `/exercises/${exerciseId}/${i}.webp`) : [],
  };
}

export interface LibraryFilters {
  query?: string;
  muscle?: MuscleGroup | "todos";
  equipment?: Equipment | "todo";
}

const normalizeText = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const MUSCLE_ORDER: MuscleGroup[] = ["Pecho", "Espalda", "Piernas", "Hombros", "Brazos", "Core"];

/** Biblioteca filtrada por texto (sin acentos), músculo y equipamiento exacto; ordenada por músculo. */
export function searchExerciseLibrary(filters: LibraryFilters = {}): Exercise[] {
  const words = normalizeText(filters.query ?? "")
    .split(/\s+/)
    .filter(Boolean);
  return EXERCISE_CATALOG.filter((ex) => {
    if (filters.muscle && filters.muscle !== "todos" && ex.muscle !== filters.muscle) return false;
    if (filters.equipment && filters.equipment !== "todo" && ex.equipment !== filters.equipment) {
      return false;
    }
    // «tríceps» también encuentra el press francés o los fondos, que no lo llevan en el nombre.
    const arm = ex.pattern === "biceps" || ex.pattern === "triceps" ? ex.pattern : "";
    const haystack = normalizeText(`${ex.name} ${ex.muscle} ${arm}`);
    return words.every((w) => haystack.includes(w));
  }).sort((a, b) => MUSCLE_ORDER.indexOf(a.muscle) - MUSCLE_ORDER.indexOf(b.muscle));
}

/** Como la biblioteca, pero solo lo que puedes hacer con tu equipamiento. */
export function searchAvailableExercises(filters: LibraryFilters = {}): Exercise[] {
  const { equipment } = getUserProfile();
  return searchExerciseLibrary(filters).filter((ex) => isExerciseAvailable(ex, equipment));
}

/** Atribución de las fotos de la biblioteca. */
export function getGuideImagesCredit() {
  return GUIDE_IMAGES_CREDIT;
}

/** Miniatura (foto inicial) del ejercicio, o null si no tiene fotos. */
export function getExerciseThumbnail(exerciseId: string): string | null {
  return EXERCISE_GUIDES[exerciseId]?.source ? `/exercises/${exerciseId}/0.webp` : null;
}

/** Sustituye el ejercicio planificado recalculando la carga para el nuevo. */
/** Series de aproximación de cada ejercicio de la sesión (vacío si no tocan). */
export function getSessionWarmups(planned: PlannedExercise[]): WarmupSet[][] {
  return sessionWarmups(
    planned.map((p) => ({ exercise: getExerciseById(p.exerciseId), workKg: p.targetKg })),
  );
}

export function substituteExercise(
  planned: PlannedExercise,
  toExerciseId: string,
): PlannedExercise {
  const from = getExerciseById(planned.exerciseId);
  const to = getExerciseById(toExerciseId);
  if (!from || !to || from.id === to.id) return planned;
  const next = substitutePlannedExercise(planned, from, to, getUserProfile(), getKnownE1rms());
  const last = allSets(getWorkoutLogs(), [to.id]).at(-1);
  return last ? { ...next, lastSessionText: `Última vez: ${formatSet(last)}` } : next;
}

const EXTRA_SETS = 2;
const EXTRA_RIR = 2;

/**
 * Ejercicio fuera del plan para hacerlo hoy: con la carga y reps de su próxima aparición en el plan o, si no está,
 * estimadas con tus marcas.
 */
export function planExtraExercise(exerciseId: string): PlannedExercise | null {
  const exercise = getExerciseById(exerciseId);
  if (!exercise) return null;
  const mesocycle = getActiveMesocycle();
  const done = completedSessionIds(mesocycle);
  const upcoming = mesocycle.weeks
    .flatMap((w) => w.sessions)
    .filter((s) => !done.has(s.id))
    .flatMap((s) => s.exercises)
    .find((pe) => pe.exerciseId === exerciseId);
  const repRange =
    upcoming?.repRange ?? (exercise.compound ? "6-8" : accessoryRepRange(mesocycle.goal));
  const targetRir = upcoming?.targetRir ?? EXTRA_RIR;
  const last = allSets(getWorkoutLogs(), [exerciseId]).at(-1);
  return {
    exerciseId,
    sets: EXTRA_SETS,
    repRange,
    targetRir,
    targetKg:
      upcoming?.targetKg ??
      targetLoad(
        estimateE1rm(exercise, getUserProfile(), getKnownE1rms()),
        repRange,
        targetRir,
        exercise,
      ),
    ...(upcoming?.targetReps ? { targetReps: upcoming.targetReps } : {}),
    lastSessionText: last ? `Última vez: ${formatSet(last)}` : "Extra de hoy",
  };
}

// ── Entrenos registrados ────────────────────────────────────────────────────

export function getWorkoutLogs(): WorkoutLog[] {
  const logs = readJson<WorkoutLog[]>(STORAGE_KEYS.workouts, []);
  if (logs.every(logIsCurrent)) return logs;
  // Registros antiguos (mancuernas como suma de las dos): se pasan al formato actual una sola vez.
  const migrated = logs.map((l) => migrateLogLoads(l, getExerciseById));
  writeJson(STORAGE_KEYS.workouts, migrated);
  migrated.forEach((l, i) => {
    if (l !== logs[i]) markDirty("workouts", l.id, MIGRATION_STAMP);
  });
  return migrated;
}

export function saveWorkoutLog(log: WorkoutLog): void {
  writeJson(STORAGE_KEYS.workouts, [...getWorkoutLogs().filter((l) => l.id !== log.id), log]);
  markDirty("workouts", log.id);
}

/** Mejor e1RM registrado; para los básicos, el 1RM inicial del onboarding cuenta como marca. */
export function getBestE1rm(exerciseId: string): number {
  const logged = bestE1rm(getWorkoutLogs(), exerciseId);
  const { initial1RM } = getUserProfile();
  const baseline =
    exerciseId === liftExerciseId("banca")
      ? initial1RM.banca
      : exerciseId === liftExerciseId("sentadilla")
        ? initial1RM.sentadilla
        : exerciseId === liftExerciseId("peso-muerto")
          ? initial1RM.pesoMuerto
          : null;
  return Math.max(logged, baseline ?? 0);
}

/** Mejor e1RM registrado por ejercicio, para alimentar el generador. */
export function getKnownE1rms(): Record<string, number> {
  const known: Record<string, number> = {};
  for (const set of allSets(getWorkoutLogs())) {
    known[set.exerciseId] = Math.max(known[set.exerciseId] ?? 0, set.e1rm);
  }
  return known;
}

// ── Mesociclo ───────────────────────────────────────────────────────────────

export function getActiveMesocycle(): Mesocycle {
  const saved = readJson<Mesocycle | null>(STORAGE_KEYS.mesocycle, null);
  // Generado solo porque faltaba: pierde contra el de la nube (no es una decisión del usuario).
  if (!saved) return regenerateMesocycle(getUserProfile(), { auto: true });
  if ((saved.loadFormat ?? 0) >= LOAD_FORMAT) return saved;
  const migrated = migrateMesocycleLoads(saved, getExerciseById);
  writeJson(STORAGE_KEYS.mesocycle, migrated);
  markDirty("mesocycle", "me", MIGRATION_STAMP);
  return migrated;
}

export function saveMesocycle(mesocycle: Mesocycle, { auto = false } = {}): void {
  writeJson(STORAGE_KEYS.mesocycle, mesocycle);
  markDirty("mesocycle", "me", auto ? EPOCH : undefined);
}

/** Crea un mesociclo nuevo para el perfil usando el historial real como referencia de cargas. */
export function regenerateMesocycle(profile: UserProfile, { auto = false } = {}): Mesocycle {
  const mesocycle = generateMesocycle(profile, EXERCISE_CATALOG, { knownE1rm: getKnownE1rms() });
  saveMesocycle(mesocycle, { auto });
  return mesocycle;
}

function completedSessionIds(mesocycle: Mesocycle): Set<string> {
  return new Set(
    getWorkoutLogs()
      .filter((l) => l.mesocycleId === mesocycle.id)
      .map((l) => l.sessionId),
  );
}

export interface SessionRef {
  week: GeneratedWeek;
  session: PlannedSession;
  index: number;
}

/** Próxima sesión pendiente (la "misión de hoy"); null si el mesociclo está completo. */
export function getNextSession(mesocycle = getActiveMesocycle()): SessionRef | null {
  const done = completedSessionIds(mesocycle);
  let index = 0;
  for (const week of mesocycle.weeks) {
    for (const session of week.sessions) {
      index += 1;
      if (!done.has(session.id)) return { week, session, index };
    }
  }
  return null;
}

export function getMesocycle(): MesocycleWeek[] {
  const mesocycle = getActiveMesocycle();
  const done = completedSessionIds(mesocycle);
  const next = getNextSession(mesocycle);
  const currentWeek = next?.week.weekNumber ?? mesocycle.weeks.length;

  return mesocycle.weeks.map((week) => ({
    weekNumber: week.weekNumber,
    phase: week.phase,
    intensityLabel: week.intensityLabel,
    isCurrent: week.weekNumber === currentWeek,
    days: week.sessions.map((session) => ({
      dayLabel: session.dayLabel,
      sessionTitle: session.title,
      focus: session.focus,
      completed: done.has(session.id),
      isToday: next?.session.id === session.id,
    })),
  }));
}

function toWorkoutPlan(ref: SessionRef): WorkoutPlan {
  const logs = getWorkoutLogs();
  return {
    id: ref.session.id,
    title: ref.session.title,
    questCode: `MISIÓN S${ref.week.weekNumber} · #${ref.index}`,
    estimatedMinutes: ref.session.estimatedMinutes,
    muscles: ref.session.muscles,
    exercises: ref.session.exercises.map((pe) => {
      const last = allSets(logs, [pe.exerciseId]).at(-1);
      return {
        ...pe,
        lastSessionText: last ? `Última vez: ${formatSet(last)}` : pe.lastSessionText,
      };
    }),
  };
}

/** Sesión de hoy: la próxima pendiente o, si el mesociclo terminó, la última. */
export function getTodayWorkout(): WorkoutPlan {
  const mesocycle = getActiveMesocycle();
  const next = getNextSession(mesocycle);
  if (next) return toWorkoutPlan(next);
  const week = mesocycle.weeks.at(-1)!;
  const session = week.sessions.at(-1)!;
  const total = mesocycle.weeks.reduce((n, w) => n + w.sessions.length, 0);
  return toWorkoutPlan({ week, session, index: total });
}

export interface CompleteWorkoutInput {
  workout: WorkoutPlan;
  durationSeconds: number;
  /**
   * Mismo orden que workout.exercises; exerciseId puede diferir si se sustituyó. Los que van detrás son extra
   * (añadidos por el usuario): se registran pero no mueven el plan.
   */
  exercises: { exerciseId: string; plannedExerciseId: string; sets: PerformedSet[] }[];
  profile: UserProfile;
  /** Estado del entreno en pantalla: se guarda para poder deshacer y seguir donde estaba. */
  draft?: WorkoutDraft;
}

export interface CompleteWorkoutResult {
  log: WorkoutLog;
  summary: WorkoutSummary;
  /** Cambios de XP/nivel/rango para guardar en el perfil. */
  profilePatch: Pick<UserProfile, "xp" | "level" | "nextLevelXp" | "hunterRank">;
}

/**
 * Cierra la sesión: marca PRs contra el mejor histórico, guarda el registro, aplica la doble
 * progresión al resto del mesociclo, calcula XP y, si el mesociclo terminó, genera el siguiente.
 */
export function completeWorkout(input: CompleteWorkoutInput): CompleteWorkoutResult {
  let mesocycle = getActiveMesocycle();
  const mesocycleBefore = mesocycle;
  const progressions: ProgressionNote[] = [];
  const prNames: string[] = [];
  let totalVolumeKg = 0;
  let completedSets = 0;

  const exercises: LoggedExercise[] = input.exercises
    .map((ex, idx) => ({ ...ex, extra: idx >= input.workout.exercises.length }))
    .filter((ex) => ex.sets.length > 0)
    .map((ex) => {
      let best = getBestE1rm(ex.exerciseId);
      const sets: LoggedSet[] = ex.sets.map((set) => {
        const e1rm = calculateE1rm(set.kg, set.reps, set.rir);
        const isPr = best > 0 && e1rm > best;
        best = Math.max(best, e1rm);
        completedSets += 1;
        totalVolumeKg += set.kg * set.reps;
        return { kg: set.kg, reps: set.reps, rir: set.rir, e1rm, isPr };
      });
      const exercise = getExerciseById(ex.exerciseId);
      if (sets.some((s) => s.isPr) && exercise) prNames.push(exercise.name);
      return {
        exerciseId: ex.exerciseId,
        plannedExerciseId: ex.plannedExerciseId,
        sets,
        ...(ex.extra ? { extra: true } : {}),
      };
    });

  // Progresión: solo si se hizo el ejercicio del plan (un sustituto no aparece en sesiones futuras).
  const previousLogs = getWorkoutLogs();
  const deload =
    mesocycle.weeks.find((w) => w.sessions.some((ss) => ss.id === input.workout.id))?.phase ===
    "Descarga";
  const breaks = new Map<string, PlateauBreakKind>();
  input.workout.exercises.forEach((planned, idx) => {
    const done = input.exercises[idx];
    if (!done || done.sets.length === 0 || done.exerciseId !== planned.exerciseId) return;
    const exercise = getExerciseById(planned.exerciseId);
    const exerciseName = exercise?.name ?? planned.exerciseId;
    const prescription = {
      kg: planned.targetKg,
      repRange: planned.repRange,
      targetRir: planned.targetRir,
    };
    // Salto según el ejercicio y la carga (micro-cargas) y, si es grande para el peso, más reps antes de subir.
    // Las series de más (por encima de las del plan) se hacen ya cansado: no frenan la progresión.
    const plannedSets = done.sets.slice(0, planned.sets);
    const workKg = Math.max(0, ...plannedSets.map((st) => st.kg));
    const increment = incrementFor(exercise, workKg);
    const result = snapProgression(
      applyDoubleProgression(
        prescription,
        plannedSets,
        increment,
        extraTopRepsFor(increment, workKg),
      ),
      exercise,
    );

    // Estancamiento: si toca subir se le da la oportunidad; en descarga no se evalúa.
    if (exercise && !deload && result.decision !== "increase-load") {
      const today = Math.max(0, ...done.sets.map((st) => calculateE1rm(st.kg, st.reps, st.rir)));
      const exposures = [
        ...exerciseExposures(previousLogs, planned.exerciseId),
        { e1rm: today, deload: false },
      ];
      const stalled = stalledSessions(exposures);
      const broken =
        stalled > 0
          ? applyPlateauBreak({
              mesocycle,
              fromSessionId: input.workout.id,
              exercise,
              prescription,
              workKg,
              e1rm: blockBestE1rm(exposures),
              sessionsStalled: stalled,
              kind: nextBreakKind(exposures),
              catalog: EXERCISE_CATALOG,
              input: getUserProfile(),
              knownE1rm: getKnownE1rms(),
            })
          : null;
      if (broken) {
        mesocycle = broken.mesocycle;
        breaks.set(planned.exerciseId, broken.kind);
        progressions.push({
          exerciseName,
          exerciseId: planned.exerciseId,
          decision: broken.kind === "descarga" ? "decrease-load" : "hold",
          nextKg: broken.nextKg,
          nextTargetReps: broken.nextTargetReps,
          plateauBreak: { kind: broken.kind, message: broken.message },
        });
        return;
      }
    }

    mesocycle = applyProgressionToMesocycle(
      mesocycle,
      input.workout.id,
      planned.exerciseId,
      prescription,
      result,
      exercise ? (kg) => roundLoad(exercise, kg) : undefined,
    );
    progressions.push({
      exerciseName,
      exerciseId: planned.exerciseId,
      decision: result.decision,
      nextKg: result.nextKg,
      nextTargetReps: result.nextTargetReps,
    });
  });

  // Sesiones a tu tiempo: con tu ritmo real (hoy incluido), si a las próximas les sobran minutos se rellenan.
  let timeFit: WorkoutSummary["timeFit"];
  const pace = minutesPerSet([
    ...previousLogs,
    {
      completedAt: new Date().toISOString(),
      durationSeconds: input.durationSeconds,
      deload,
      exercises: input.exercises,
    },
  ]);
  if (pace) {
    const fit = fitMesocycleToTime(
      mesocycle,
      input.workout.id,
      input.profile.sessionMinutes,
      pace,
      {
        catalog: EXERCISE_CATALOG,
        input: getUserProfile(),
        knownE1rm: getKnownE1rms(),
      },
    );
    if (fit) {
      mesocycle = fit.mesocycle;
      timeFit = {
        addedSets: fit.addedSets,
        nextSessionMinutes: fit.nextSessionMinutes,
        sessionMinutes: input.profile.sessionMinutes,
      };
    }
  }
  saveMesocycle(mesocycle);

  const xpEarned = sessionXp(completedSets, prNames.length);
  const log: WorkoutLog = {
    id: uniqueId("log"),
    sessionId: input.workout.id,
    mesocycleId: mesocycle.id,
    title: input.workout.title,
    completedAt: input.draft?.completedAt ?? new Date().toISOString(),
    durationSeconds: input.durationSeconds,
    exercises: exercises.map((ex) => {
      const kind = ex.extra ? undefined : breaks.get(ex.exerciseId);
      return kind ? { ...ex, plateauBreak: kind } : ex;
    }),
    xpEarned,
    ...(deload ? { deload: true } : {}),
    loadFormat: LOAD_FORMAT,
  };
  saveWorkoutLog(log);

  const { leveledUp, ...progress } = addXp(input.profile, xpEarned);
  const profilePatch = {
    xp: progress.xp,
    level: progress.level,
    nextLevelXp: progress.nextLevelXp,
    hunterRank: progress.hunterRank,
  };

  const mesocycleCompleted = getNextSession(mesocycle) === null;
  if (mesocycleCompleted) regenerateMesocycle({ ...input.profile, ...profilePatch });

  if (input.draft) {
    const { xp, level, nextLevelXp, hunterRank } = input.profile;
    writeJson(STORAGE_KEYS.workoutUndo, {
      logId: log.id,
      title: log.title,
      completedAt: log.completedAt,
      finishedAt: new Date().toISOString(),
      mesocycleAfterId: getActiveMesocycle().id,
      mesocycle: mesocycleBefore,
      profile: { xp, level, nextLevelXp, hunterRank },
      draft: input.draft,
    } satisfies WorkoutUndo);
  }

  return {
    log,
    profilePatch,
    summary: {
      workoutTitle: input.workout.title,
      totalVolumeKg: Math.round(totalVolumeKg),
      completedSets,
      prsCount: prNames.length,
      prNames,
      durationSeconds: input.durationSeconds,
      xpEarned,
      leveledUp,
      newLevel: progress.level,
      newRank: progress.hunterRank,
      progressions,
      mesocycleCompleted,
      ...(timeFit ? { timeFit } : {}),
    },
  };
}

// ── Deshacer el último entreno ──────────────────────────────────────────────

/** Tiempo para reabrir un entreno terminado sin querer. */
export const UNDO_WINDOW_MS = 48 * 3600 * 1000;

interface WorkoutUndo {
  logId: string;
  title: string;
  /** Fecha del registro: al volver a terminar se conserva (cuenta para el día en que se entrenó). */
  completedAt: string;
  finishedAt: string;
  /** Mesociclo activo tras cerrar (si luego cambia, p. ej. rehaciendo el onboarding, ya no se deshace). */
  mesocycleAfterId: string;
  /** Mesociclo antes de cerrar: sin la progresión, los cambios anti-estancamiento ni el relleno de tiempo. */
  mesocycle: Mesocycle;
  profile: Pick<UserProfile, "xp" | "level" | "nextLevelXp" | "hunterRank">;
  draft: WorkoutDraft;
}

function readUndo(now: number): WorkoutUndo | null {
  const undo = readJson<WorkoutUndo | null>(STORAGE_KEYS.workoutUndo, null);
  if (!undo || now - Date.parse(undo.finishedAt) > UNDO_WINDOW_MS) return null;
  const logs = getWorkoutLogs();
  const latest = logs.reduce<WorkoutLog | null>(
    (a, l) => (!a || l.completedAt >= a.completedAt ? l : a),
    null,
  );
  // Solo el último entreno y con el mismo plan: si hay otro después o el plan cambió, ya no.
  if (latest?.id !== undo.logId || getActiveMesocycle().id !== undo.mesocycleAfterId) return null;
  return undo;
}

/** Último entreno que aún se puede reabrir (este dispositivo, 48 h), o null. */
export function getUndoableWorkout(now = Date.now()): { title: string; finishedAt: string } | null {
  const undo = readUndo(now);
  return undo ? { title: undo.title, finishedAt: undo.finishedAt } : null;
}

/**
 * Deshace el último entreno: borra el registro, devuelve el plan a como estaba y deja el entreno a medias
 * (series marcadas, ejercicio y cronómetro) para seguir. Devuelve el XP a restaurar en el perfil, o null.
 */
export function undoLastWorkout(
  now = Date.now(),
): Pick<UserProfile, "xp" | "level" | "nextLevelXp" | "hunterRank"> | null {
  const undo = readUndo(now);
  if (!undo) return null;
  writeJson(
    STORAGE_KEYS.workouts,
    getWorkoutLogs().filter((l) => l.id !== undo.logId),
  );
  markDirty("workouts", undo.logId);
  saveMesocycle(undo.mesocycle);
  // El cronómetro sigue donde se quedó, no cuenta el tiempo desde que se terminó.
  const { firstSetAt, lastSetAt } = undo.draft;
  const shift = lastSetAt ? now - lastSetAt : 0;
  saveWorkoutDraft({
    ...undo.draft,
    startedAt: now,
    firstSetAt: firstSetAt ? firstSetAt + shift : null,
    lastSetAt: lastSetAt ? now : null,
    restEndsAt: null,
    completedAt: undo.completedAt,
  });
  removeKey(STORAGE_KEYS.workoutUndo);
  return undo.profile;
}

/**
 * Ajusta las sesiones pendientes a tus minutos con tu ritmo real (al abrir la app, tras sincronizar). Idempotente.
 * true si ha cambiado el plan.
 */
export function fitPendingSessionsToTime(): boolean {
  const logs = getWorkoutLogs();
  const pace = minutesPerSet(logs);
  if (!pace) return false;
  const mesocycle = getActiveMesocycle();
  const done = completedSessionIds(mesocycle);
  const lastDone = mesocycle.weeks
    .flatMap((w) => w.sessions)
    .filter((s) => done.has(s.id))
    .at(-1);
  const profile = getUserProfile();
  const fit = fitMesocycleToTime(mesocycle, lastDone?.id ?? null, profile.sessionMinutes, pace, {
    catalog: EXERCISE_CATALOG,
    input: profile,
    knownE1rm: getKnownE1rms(),
  });
  if (!fit) return false;
  saveMesocycle(fit.mesocycle);
  return true;
}

// ── Progreso ────────────────────────────────────────────────────────────────

export function getE1rmHistory(liftId: LiftId): WeeklyE1rmPoint[] {
  const exerciseId = liftExerciseId(liftId);
  return exerciseId ? weeklyBestE1rm(getWorkoutLogs(), [exerciseId]) : [];
}

/** Datos de MacroQuest si el usuario tiene activada la sincronización y los hay. */
function macroQuestSnapshot() {
  if (!getUserProfile().macroQuestSync) return null;
  const cached = getCachedNutrition();
  return cached?.snapshot.connected ? cached.snapshot : null;
}

/** Nutrición semanal de MacroQuest (8 semanas, solo las que tienen registros). Vacío sin MacroQuest. */
export function getWeeklyNutrition(today = new Date()): WeeklyNutritionPoint[] {
  const snapshot = macroQuestSnapshot();
  if (!snapshot) return [];
  return nutritionWeeks(snapshot, today)
    .filter((w) => w.kcal !== null)
    .map((w, i) => ({
      week: w.label,
      weekIndex: i + 1,
      proteinG: w.protein ?? 0,
      kcal: w.kcal ?? 0,
    }));
}

/** Veredicto semanal cruzando fuerza y MacroQuest; null sin datos de MacroQuest. */
export function getWeeklyVerdict(today = new Date()): Verdict | null {
  const snapshot = macroQuestSnapshot();
  if (!snapshot) return null;
  const profile = getUserProfile();
  const liftIds = MAIN_LIFTS.map((l) => liftExerciseId(l.id)).filter((id) => id !== undefined);
  return computeVerdict({
    goal: snapshot.goal ?? fallbackMacroGoal(profile.goal),
    trainingGoal: profile.goal,
    nutrition: snapshot,
    strength: strengthTrend(getWorkoutLogs(), liftIds, today),
    bodyweightKg: profile.bodyweightKg,
    today,
  });
}

/** Un PR por ejercicio y sesión (su mejor serie marcada como PR), los más recientes primero. */
export function getRecentPRs(limit = 4): PersonalRecord[] {
  const logs = [...getWorkoutLogs()].sort(
    (a, b) => new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime(),
  );
  const bestSoFar = new Map<string, number>();
  const prs: PersonalRecord[] = [];

  for (const log of logs) {
    for (const ex of log.exercises) {
      const previous = bestSoFar.get(ex.exerciseId) ?? 0;
      const top = ex.sets.filter((set) => set.isPr).sort((a, b) => b.e1rm - a.e1rm)[0];
      if (top) {
        const exercise = getExerciseById(ex.exerciseId);
        prs.push({
          id: `${log.id}:${ex.exerciseId}`,
          exerciseName: exercise?.name ?? ex.exerciseId,
          liftId: exercise?.liftId ?? "banca",
          e1rmKg: top.e1rm,
          setSummary: formatSet(top),
          dateLabel: relativeDayLabel(log.completedAt),
          deltaKg: previous > 0 ? Math.round((top.e1rm - previous) * 10) / 10 : 0,
        });
      }
      const sessionBest = ex.sets.reduce((max, set) => Math.max(max, set.e1rm), 0);
      bestSoFar.set(ex.exerciseId, Math.max(previous, sessionBest));
    }
  }
  return prs.reverse().slice(0, limit);
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Causa probable cruzando con nutrición (MacroQuest): caída de proteína/kcal o fatiga. */
function explainPlateau(weeksStalled: number): string {
  const nutrition = getWeeklyNutrition();
  if (nutrition.length <= weeksStalled) {
    return "Conecta MacroQuest para saber si la causa es tu nutrición. Si comes bien, probablemente acumulas fatiga: valora una descarga.";
  }
  const recent = nutrition.slice(-weeksStalled);
  const before = nutrition.slice(0, -weeksStalled);
  const proteinBefore = Math.round(avg(before.map((n) => n.proteinG)));
  const proteinNow = Math.round(avg(recent.map((n) => n.proteinG)));
  const kcalDrop = Math.round(avg(before.map((n) => n.kcal)) - avg(recent.map((n) => n.kcal)));

  if (proteinBefore > 0 && proteinNow < proteinBefore * 0.9) {
    const kcalText = kcalDrop >= 150 ? ` y tus calorías bajaron ${kcalDrop} kcal` : "";
    return `Tu proteína media cayó de ${proteinBefore} g a ${proteinNow} g/día en las últimas ${weeksStalled} semanas${kcalText}.`;
  }
  if (kcalDrop >= 250) {
    return `Tus calorías medias bajaron ${kcalDrop} kcal en las últimas ${weeksStalled} semanas: estás en déficit.`;
  }
  return "Tu nutrición es estable: probablemente acumulas fatiga. Valora una descarga o cambiar el rango de reps.";
}

export function getStagnationAlert(liftId: LiftId): StagnationAlert | null {
  const history = getE1rmHistory(liftId);
  const plateau = detectPlateau(history.map((p) => p.e1rmKg));
  if (!plateau.stalled) return null;

  const liftName = MAIN_LIFTS.find((l) => l.id === liftId)?.shortLabel ?? "Ejercicio";
  return {
    liftId,
    liftName,
    weeksStalled: plateau.weeksStalled,
    summary: `${liftName} estancada ${plateau.weeksStalled} semanas`,
    cause: explainPlateau(plateau.weeksStalled),
  };
}

/** Objetivo semanal de constancia (días por semana del perfil) con la frase para Hoy. */
export function getWeeklyGoal(now = new Date()): WeeklyGoal & { message: string } {
  const goal = weeklyGoal(getWorkoutLogs(), getUserProfile().daysPerWeek, now);
  return { ...goal, message: weeklyGoalMessage(goal) };
}

// ── Ajuste del plan con IA ───────────────────────────────────────────────────

/** Próxima sesión pendiente de cada título (lo que ve la IA para proponer cambios). */
export function getPlanSessionsForCoach(): {
  sesiones: PlanSessionSummary[];
  proximaSesion: string | null;
} {
  const mesocycle = getActiveMesocycle();
  const done = completedSessionIds(mesocycle);
  const seen = new Map<string, PlanSessionSummary>();
  for (const session of mesocycle.weeks.flatMap((w) => w.sessions)) {
    if (done.has(session.id) || seen.has(session.title) || seen.size >= 7) continue;
    seen.set(session.title, {
      titulo: session.title,
      ejercicios: session.exercises.map((p) => ({
        id: p.exerciseId,
        nombre: getExerciseById(p.exerciseId)?.name ?? p.exerciseId,
        series: p.sets,
        reps: p.repRange,
      })),
    });
  }
  return {
    sesiones: [...seen.values()],
    proximaSesion: getNextSession(mesocycle)?.session.title ?? null,
  };
}

function planAdjust(proposal: PlanProposal): PlanAdjustResult {
  const mesocycle = getActiveMesocycle();
  return applyPlanChanges(mesocycle, proposal.cambios, {
    catalog: EXERCISE_CATALOG,
    input: getUserProfile(),
    knownE1rm: getKnownE1rms(),
    doneSessionIds: completedSessionIds(mesocycle),
    nextSessionId: getNextSession(mesocycle)?.session.id ?? null,
  });
}

/** Qué haría la propuesta, validada por el motor, sin guardar nada. */
export function previewPlanProposal(proposal: PlanProposal): PlanAdjustResult {
  return planAdjust(proposal);
}

/** Aplica la propuesta validada y la guarda (se sincroniza). */
export function applyPlanProposal(proposal: PlanProposal): PlanAdjustResult {
  const result = planAdjust(proposal);
  if (result.applied.length > 0) {
    saveMesocycle(result.mesocycle);
    // Un entreno a medias de la sesión cambiada ya no encaja con el plan nuevo.
    if (result.nextSessionChanged) clearWorkoutDraft();
  }
  return result;
}

// ── Utilidades ──────────────────────────────────────────────────────────────

/** Borra todos los datos locales (perfil, mesociclo e historial). */
export function resetLocalData(): void {
  Object.values(STORAGE_KEYS).forEach(removeKey);
  resetSyncMeta();
}

/** «Hoy», «Ayer», «Hace 3 días»… */
export function relativeDay(iso: string): string {
  return relativeDayLabel(iso);
}

/** Discos por lado para el peso total, o null si el ejercicio no va con barra o pesa menos que la barra. */
export function getPlateLoad(exerciseId: string, totalKg: number): PlateLoad | null {
  const bar = barKgFor(exerciseId);
  return bar === null ? null : plateLoad(totalKg, bar);
}
