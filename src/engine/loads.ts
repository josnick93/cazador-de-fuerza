/**
 * Cargas que existen de verdad en el gimnasio. Las mancuernas van de 2 en 2 kg (pares) y se apuntan por
 * mancuerna; las barras y máquinas siguen con sus pasos (2,5 kg, o 1 kg en cargas ligeras).
 */
import type { Exercise, Mesocycle, WorkoutLog } from "@/types";

/** Paso entre mancuernas del mueble. */
export const DUMBBELL_STEP_KG = 2;
/**
 * Formato actual de las cargas guardadas. 2 = mancuernas por mancuerna (antes, en los de dos mancuernas, se
 * apuntaba la suma de las dos).
 */
export const LOAD_FORMAT = 2;

export function isDumbbell(exercise: Exercise | undefined): boolean {
  return exercise?.dumbbells !== undefined;
}

/** Ajusta a una mancuerna que exista (par, mínimo 2 kg). */
export function roundDumbbell(kg: number, mode: "nearest" | "down" | "up" = "nearest"): number {
  const x = kg / DUMBBELL_STEP_KG;
  const n =
    mode === "down" ? Math.floor(x + 1e-9) : mode === "up" ? Math.ceil(x - 1e-9) : Math.round(x);
  return Math.max(DUMBBELL_STEP_KG, n * DUMBBELL_STEP_KG);
}

/** Paso de carga del ejercicio: mancuernas de 2 en 2; si no, 1 kg en cargas ligeras (<40) y 2,5 kg en el resto. */
export function loadStep(exercise: Exercise | undefined, referenceKg: number): number {
  if (isDumbbell(exercise)) return DUMBBELL_STEP_KG;
  return referenceKg < 40 ? 1 : 2.5;
}

/** Texto de la unidad: «kg» o «kg/mancuerna». */
export function loadUnit(exercise: Exercise | undefined, unit = "kg"): string {
  return isDumbbell(exercise) ? `${unit}/mancuerna` : unit;
}

const half = (n: number) => Math.round((n / 2) * 10) / 10;

/**
 * Pasa un registro antiguo al formato actual: en los ejercicios de dos mancuernas, kg y e1RM eran la suma de las
 * dos y pasan a ser los de una. Devuelve el mismo objeto si ya estaba al día.
 */
export function migrateLogLoads(
  log: WorkoutLog,
  byId: (id: string) => Exercise | undefined,
): WorkoutLog {
  if (log.loadFormat === LOAD_FORMAT) return log;
  return {
    ...log,
    loadFormat: LOAD_FORMAT,
    exercises: log.exercises.map((e) =>
      byId(e.exerciseId)?.dumbbells === 2
        ? { ...e, sets: e.sets.map((s) => ({ ...s, kg: half(s.kg), e1rm: half(s.e1rm) })) }
        : e,
    ),
  };
}

/**
 * Igual para el mesociclo: las cargas de dos mancuernas se dividen entre dos y todas las de mancuerna se ajustan a
 * una que exista (par).
 */
export function migrateMesocycleLoads(
  mesocycle: Mesocycle,
  byId: (id: string) => Exercise | undefined,
): Mesocycle {
  if (mesocycle.loadFormat === LOAD_FORMAT) return mesocycle;
  return {
    ...mesocycle,
    loadFormat: LOAD_FORMAT,
    weeks: mesocycle.weeks.map((w) => ({
      ...w,
      sessions: w.sessions.map((s) => ({
        ...s,
        exercises: s.exercises.map((pe) => {
          const dumbbells = byId(pe.exerciseId)?.dumbbells;
          if (!dumbbells) return pe;
          return {
            ...pe,
            targetKg: roundDumbbell(dumbbells === 2 ? pe.targetKg / 2 : pe.targetKg),
          };
        }),
      })),
    })),
  };
}
