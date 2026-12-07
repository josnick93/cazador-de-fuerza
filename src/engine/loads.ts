/**
 * Cargas que existen de verdad en el gimnasio:
 * - Mancuernas: de 2 en 2 kg (pares) y se apuntan por mancuerna.
 * - Barras: la barra más discos de 1,25 kg por lado ⇒ de 2,5 en 2,5 y nunca menos que la barra.
 * - Máquinas y poleas: de 2,5 en 2,5.
 * - Peso corporal (+ lastre): la carga incluye el cuerpo; no se redondea.
 */
import { barKgFor } from "./plates";
import type { Exercise, Mesocycle, WorkoutLog } from "@/types";

/** Paso entre mancuernas del mueble. */
export const DUMBBELL_STEP_KG = 2;
/** Paso con discos (1,25 kg por lado), máquinas y poleas. */
export const PLATE_STEP_KG = 2.5;
/**
 * Formato actual de las cargas guardadas:
 * - 2: mancuernas por mancuerna (antes, en los de dos mancuernas, se apuntaba la suma de las dos).
 * - 3: el plan solo propone cargas que se pueden poner (barra y máquinas de 2,5 en 2,5). Los registros no cambian.
 */
export const LOAD_FORMAT = 3;
const DUMBBELL_FORMAT = 2;

export type RoundMode = "nearest" | "down" | "up";

export function isDumbbell(exercise: Exercise | undefined): boolean {
  return exercise?.dumbbells !== undefined;
}

function roundToStep(kg: number, step: number, mode: RoundMode): number {
  const x = kg / step;
  const n =
    mode === "down" ? Math.floor(x + 1e-9) : mode === "up" ? Math.ceil(x - 1e-9) : Math.round(x);
  return Math.round(n * step * 100) / 100;
}

/** Ajusta a una mancuerna que exista (par, mínimo 2 kg). */
export function roundDumbbell(kg: number, mode: RoundMode = "nearest"): number {
  return Math.max(DUMBBELL_STEP_KG, roundToStep(kg, DUMBBELL_STEP_KG, mode));
}

/** Paso de carga del ejercicio: mancuernas de 2 en 2; el resto, de 2,5 en 2,5. */
export function loadStep(exercise: Exercise | undefined): number {
  return isDumbbell(exercise) ? DUMBBELL_STEP_KG : PLATE_STEP_KG;
}

/** Carga mínima: la barra vacía si va con barra; si no, un paso. */
export function minLoad(exercise: Exercise | undefined): number {
  return (exercise && barKgFor(exercise.id)) ?? loadStep(exercise);
}

/** Lleva una carga a la más cercana que existe para el ejercicio (en la dirección pedida). */
export function roundLoad(
  exercise: Exercise | undefined,
  kg: number,
  mode: RoundMode = "nearest",
): number {
  if (exercise?.strength.base === "pesoCorporal") return Math.round(kg * 100) / 100;
  return Math.max(minLoad(exercise), roundToStep(kg, loadStep(exercise), mode));
}

/** Texto de la unidad: «kg» o «kg/mancuerna». */
export function loadUnit(exercise: Exercise | undefined, unit = "kg"): string {
  return isDumbbell(exercise) ? `${unit}/mancuerna` : unit;
}

const half = (n: number) => Math.round((n / 2) * 10) / 10;

/**
 * Pasa un registro antiguo al formato actual: en los ejercicios de dos mancuernas, kg y e1RM eran la suma de las
 * dos y pasan a ser los de una. Devuelve el mismo objeto si ya estaba al día (los registros no cambian desde el 2).
 */
export function migrateLogLoads(
  log: WorkoutLog,
  byId: (id: string) => Exercise | undefined,
): WorkoutLog {
  if (logIsCurrent(log)) return log;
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

export function logIsCurrent(log: WorkoutLog): boolean {
  return (log.loadFormat ?? 0) >= DUMBBELL_FORMAT;
}

/**
 * Igual para el mesociclo: las cargas de dos mancuernas se dividen entre dos (si eran del formato antiguo) y todas
 * se ajustan a una que exista (mancuernas pares, barra y máquinas de 2,5 en 2,5).
 */
export function migrateMesocycleLoads(
  mesocycle: Mesocycle,
  byId: (id: string) => Exercise | undefined,
): Mesocycle {
  const format = mesocycle.loadFormat ?? 0;
  if (format >= LOAD_FORMAT) return mesocycle;
  return {
    ...mesocycle,
    loadFormat: LOAD_FORMAT,
    weeks: mesocycle.weeks.map((w) => ({
      ...w,
      sessions: w.sessions.map((s) => ({
        ...s,
        exercises: s.exercises.map((pe) => {
          const exercise = byId(pe.exerciseId);
          if (!exercise) return pe;
          const kg =
            exercise.dumbbells === 2 && format < DUMBBELL_FORMAT ? pe.targetKg / 2 : pe.targetKg;
          return { ...pe, targetKg: roundLoad(exercise, kg) };
        }),
      })),
    })),
  };
}
