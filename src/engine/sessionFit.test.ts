import { describe, expect, it } from "vitest";
import { EXERCISE_CATALOG } from "@/data/exercises";
import type { WorkoutLog } from "@/types";
import { generateMesocycle, type GeneratorInput } from "./generator";
import { fillSession, fitMesocycleToTime, minutesPerSet, setsCapacity } from "./sessionFit";

const input: GeneratorInput = {
  goal: "fuerza",
  daysPerWeek: 3,
  sessionMinutes: 60,
  equipment: "gimnasio",
  bodyweightKg: 78,
  initial1RM: { banca: 100, sentadilla: 135, pesoMuerto: 165 },
};
const ctx = { catalog: EXERCISE_CATALOG, input };
const byId = (id: string) => EXERCISE_CATALOG.find((e) => e.id === id)!;

const log = (day: number, minutes: number, sets: number, extra: Partial<WorkoutLog> = {}) =>
  ({
    id: `l${day}`,
    completedAt: `2026-11-${String(day).padStart(2, "0")}T10:00:00Z`,
    durationSeconds: minutes * 60,
    exercises: [{ sets: Array.from({ length: sets }, () => ({})) }],
    ...extra,
  }) as unknown as WorkoutLog;

describe("ritmo real", () => {
  it("mediana de minutos por serie; descarta descargas y duraciones raras", () => {
    const logs = [
      log(23, 375, 15), // se olvidó cerrar
      log(27, 30, 14),
      log(28, 36, 14),
      log(29, 42, 15),
      log(30, 20, 15, { deload: true }),
    ];
    expect(minutesPerSet(logs)).toBeCloseTo(36 / 14);
    expect(minutesPerSet(logs.slice(0, 3))).toBeNull(); // hacen falta 3 válidos
  });

  it("series que caben en la sesión con margen", () => {
    expect(setsCapacity(60, 2.5)).toBe(22);
  });
});

describe("rellenar sesiones", () => {
  const meso = generateMesocycle(input, EXERCISE_CATALOG, { id: "m", createdAt: "2026-01-01" });
  const session = meso.weeks[0]!.sessions[0]!;
  const sets = (s: typeof session) => s.exercises.reduce((a, e) => a + e.sets, 0);

  it("primero series en compuestos (máx. 4), luego un accesorio nuevo, sin pasarse", () => {
    const before = sets(session);
    const filled = fillSession(session, before + 6, meso.goal, ctx);
    expect(sets(filled)).toBeLessThanOrEqual(before + 6);
    expect(sets(filled)).toBeGreaterThan(before);
    filled.exercises.forEach((pe) => expect(pe.sets).toBeLessThanOrEqual(4));
    const compounds = filled.exercises.filter((pe) => byId(pe.exerciseId).compound);
    expect(compounds.every((pe) => pe.sets === 4)).toBe(true);
    // Las cargas no cambian.
    session.exercises.forEach((pe, i) => expect(filled.exercises[i]!.targetKg).toBe(pe.targetKg));
  });

  it("añade un accesorio de un patrón que falte, con carga posible", () => {
    const filled = fillSession(session, 40, meso.goal, ctx);
    expect(filled.exercises.length).toBe(session.exercises.length + 1);
    const added = filled.exercises.at(-1)!;
    const patterns = session.exercises.map((pe) => byId(pe.exerciseId).pattern);
    expect(patterns).not.toContain(byId(added.exerciseId).pattern);
    expect(added.lastSessionText).toMatch(/tiempo/);
    expect(added.targetKg).toBeGreaterThan(0);
  });

  it("no cambia nada si sobra poco", () => {
    expect(fillSession(session, sets(session) + 1, meso.goal, ctx)).toBe(session);
  });

  it("solo sesiones futuras y nunca la descarga", () => {
    const fit = fitMesocycleToTime(meso, session.id, 60, 2.5, ctx)!;
    expect(fit.addedSets).toBeGreaterThan(0);
    expect(fit.mesocycle.weeks[0]!.sessions[0]).toBe(session);
    const deloadBefore = meso.weeks.at(-1)!.sessions.map(sets);
    expect(fit.mesocycle.weeks.at(-1)!.sessions.map(sets)).toEqual(deloadBefore);
    expect(fit.nextSessionMinutes).toBeLessThanOrEqual(55);
    expect(fit.nextSessionSets).toBeGreaterThan(sets(meso.weeks[0]!.sessions[1]!));
    // Ya ajustado: no vuelve a cambiar.
    expect(fitMesocycleToTime(fit.mesocycle, session.id, 60, 2.5, ctx)).toBeNull();
  });

  it("si ya vas justo de tiempo, no toca nada", () => {
    expect(fitMesocycleToTime(meso, session.id, 60, 4, ctx)).toBeNull();
  });
});
