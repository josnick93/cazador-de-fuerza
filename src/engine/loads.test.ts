import { describe, expect, it } from "vitest";
import { EXERCISE_CATALOG } from "@/data/exercises";
import type { Mesocycle, WorkoutLog } from "@/types";
import { generateMesocycle } from "./generator";
import {
  LOAD_FORMAT,
  loadUnit,
  migrateLogLoads,
  migrateMesocycleLoads,
  roundDumbbell,
  roundLoad,
} from "./loads";
import { applyDoubleProgression, incrementFor, snapProgression } from "./progression";

const byId = (id: string) => EXERCISE_CATALOG.find((e) => e.id === id);
const ex = (id: string) => byId(id)!;

describe("mancuernas", () => {
  it("se redondean a pares en la dirección pedida", () => {
    expect(roundDumbbell(18.75)).toBe(18);
    expect(roundDumbbell(19)).toBe(20);
    expect(roundDumbbell(19, "down")).toBe(18);
    expect(roundDumbbell(17, "up")).toBe(18);
    expect(roundDumbbell(18, "up")).toBe(18);
    expect(roundDumbbell(0.5)).toBe(2);
  });

  it("suben de 2 en 2 y con más reps antes del salto", () => {
    expect(incrementFor(ex("ex-curl-mancuernas"), 12)).toBe(2);
    const r = snapProgression(
      applyDoubleProgression(
        { kg: 17, repRange: "8-10", targetRir: 2 },
        [{ kg: 17, reps: 12, rir: 2 }],
        2,
        2,
      ),
      ex("ex-curl-mancuernas"),
    );
    // 17 + 2 = 19 → la siguiente que existe: 20.
    expect(r.decision).toBe("increase-load");
    expect(r.nextKg).toBe(20);
    expect(loadUnit(ex("ex-curl-mancuernas"))).toBe("kg/mancuerna");
    expect(loadUnit(ex("ex-banca-barra"))).toBe("kg");
  });

  it("el generador solo propone mancuernas pares", () => {
    const m = generateMesocycle(
      {
        goal: "hipertrofia",
        daysPerWeek: 3,
        sessionMinutes: 60,
        equipment: "mancuernas",
        bodyweightKg: 78,
        initial1RM: { banca: 100, sentadilla: 135, pesoMuerto: 165 },
      },
      EXERCISE_CATALOG,
    );
    expect(m.loadFormat).toBe(LOAD_FORMAT);
    const loads = m.weeks
      .flatMap((w) => w.sessions)
      .flatMap((s) => s.exercises)
      .filter((pe) => byId(pe.exerciseId)?.dumbbells);
    expect(loads.length).toBeGreaterThan(0);
    loads.forEach((pe) => expect(pe.targetKg % 2).toBe(0));
  });
});

describe("barra y máquinas", () => {
  it("de 2,5 en 2,5 y nunca por debajo de la barra", () => {
    expect(roundLoad(ex("ex-curl-barra"), 22)).toBe(22.5);
    expect(roundLoad(ex("ex-curl-barra"), 32, "down")).toBe(30);
    expect(roundLoad(ex("ex-curl-barra"), 4)).toBe(10); // barra Z vacía
    expect(roundLoad(ex("ex-banca-barra"), 12)).toBe(20); // barra olímpica vacía
    expect(roundLoad(ex("ex-elevaciones-laterales"), 4.2)).toBe(5);
    // Peso corporal + lastre: no se toca.
    expect(roundLoad(ex("ex-dominadas"), 97.3)).toBe(97.3);
  });

  it("al subir desde un peso que no se puede cargar, va al siguiente que sí", () => {
    const r = snapProgression(
      applyDoubleProgression(
        { kg: 22, repRange: "8-10", targetRir: 2 },
        [{ kg: 22, reps: 12, rir: 2 }],
        2.5,
        2,
      ),
      ex("ex-curl-barra"),
    );
    expect(r.nextKg).toBe(25);
  });

  it("el generador solo propone cargas que se pueden poner", () => {
    const m = generateMesocycle(
      {
        goal: "fuerza",
        daysPerWeek: 3,
        sessionMinutes: 60,
        equipment: "gimnasio",
        bodyweightKg: 78,
        initial1RM: { banca: null, sentadilla: null, pesoMuerto: null },
      },
      EXERCISE_CATALOG,
    );
    m.weeks
      .flatMap((w) => w.sessions)
      .flatMap((s) => s.exercises)
      .forEach((pe) => {
        const e = ex(pe.exerciseId);
        if (e.strength.base !== "pesoCorporal") expect(roundLoad(e, pe.targetKg)).toBe(pe.targetKg);
      });
  });
});

describe("migración de cargas antiguas", () => {
  const log: WorkoutLog = {
    id: "l",
    sessionId: "s",
    mesocycleId: "m",
    title: "",
    completedAt: "2026-12-06T10:00:00Z",
    durationSeconds: 0,
    xpEarned: 0,
    exercises: [
      {
        exerciseId: "ex-press-hombro-mancuernas",
        plannedExerciseId: "ex-press-hombro-mancuernas",
        sets: [{ kg: 40, reps: 5, rir: 2, e1rm: 49.3, isPr: false }],
      },
      {
        exerciseId: "ex-remo-mancuerna",
        plannedExerciseId: "ex-remo-mancuerna",
        sets: [{ kg: 31.5, reps: 5, rir: 2, e1rm: 38.9, isPr: false }],
      },
    ],
  };

  it("divide entre dos las de dos mancuernas y deja las de una", () => {
    const m = migrateLogLoads(log, byId);
    expect(m.loadFormat).toBe(LOAD_FORMAT);
    expect(m.exercises[0]!.sets[0]).toMatchObject({ kg: 20, e1rm: 24.7 });
    expect(m.exercises[1]!.sets[0]!.kg).toBe(31.5);
    // Idempotente.
    expect(migrateLogLoads(m, byId)).toBe(m);
  });

  it("el mesociclo pasa a mancuernas pares por mancuerna", () => {
    const meso = {
      id: "m",
      createdAt: "",
      goal: "hipertrofia",
      template: "fullbody",
      templateName: "",
      weeks: [
        {
          weekNumber: 1,
          phase: "Acumulación",
          intensityLabel: "",
          targetRir: 2,
          sessions: [
            {
              id: "s",
              dayLabel: "L",
              title: "",
              focus: "",
              muscles: [],
              estimatedMinutes: 60,
              exercises: [
                { exerciseId: "ex-press-hombro-mancuernas", targetKg: 43 },
                { exerciseId: "ex-remo-mancuerna", targetKg: 33.5 },
                { exerciseId: "ex-banca-barra", targetKg: 77.5 },
              ],
            },
          ],
        },
      ],
    } as unknown as Mesocycle;
    const m = migrateMesocycleLoads(meso, byId);
    expect(m.weeks[0]!.sessions[0]!.exercises.map((e) => e.targetKg)).toEqual([22, 34, 77.5]);
    expect(migrateMesocycleLoads(m, byId)).toBe(m);
  });

  it("un plan ya por mancuerna (formato 2) no se vuelve a dividir; la barra pasa a cargas posibles", () => {
    const v2 = {
      id: "m",
      loadFormat: 2,
      weeks: [
        {
          sessions: [
            {
              exercises: [
                { exerciseId: "ex-press-hombro-mancuernas", targetKg: 20 },
                { exerciseId: "ex-curl-barra", targetKg: 32 },
                { exerciseId: "ex-remo-barra", targetKg: 67.5 },
              ],
            },
          ],
        },
      ],
    } as unknown as Mesocycle;
    const m = migrateMesocycleLoads(v2, byId);
    expect(m.loadFormat).toBe(LOAD_FORMAT);
    expect(m.weeks[0]!.sessions[0]!.exercises.map((e) => e.targetKg)).toEqual([20, 32.5, 67.5]);
  });
});
