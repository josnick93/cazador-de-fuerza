import { beforeEach, describe, expect, it } from "vitest";
import { seedLogs, seedProfile, weeklyBenchLogs } from "@/test/fixtures";
import {
  completeWorkout,
  getActiveMesocycle,
  getBestE1rm,
  getE1rmHistory,
  getMesocycle,
  getRecentPRs,
  getStagnationAlert,
  getTodayWorkout,
  getUserProfile,
  getUndoableWorkout,
  getWorkoutLogs,
  planExtraExercise,
  regenerateMesocycle,
  searchAvailableExercises,
  undoLastWorkout,
} from "./strengthService";
import { getWorkoutDraft, type WorkoutDraft } from "./workoutDraftService";
import { STORAGE_KEYS } from "./storage";

function finishToday(sets = [{ kg: 90, reps: 6, rir: 2 }], draft?: WorkoutDraft) {
  const workout = getTodayWorkout();
  const first = workout.exercises[0]!;
  return completeWorkout({
    workout,
    durationSeconds: 3000,
    exercises: [{ exerciseId: first.exerciseId, plannedExerciseId: first.exerciseId, sets }],
    profile: getUserProfile(),
    ...(draft ? { draft } : {}),
  });
}

function draftFor(firstSetAt: number, lastSetAt: number): WorkoutDraft {
  const workout = getTodayWorkout();
  return {
    workoutId: workout.id,
    plannedList: workout.exercises,
    currentIdx: 2,
    setsByExercise: {},
    startedAt: firstSetAt,
    firstSetAt,
    lastSetAt,
    restEndsAt: null,
  };
}

describe("strengthService (persistencia local)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("pasa los registros antiguos de mancuernas a peso por mancuerna, una sola vez", () => {
    const old = {
      id: "old",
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
          sets: [{ kg: 40, reps: 5, rir: 2, e1rm: 49.3, isPr: true }],
        },
      ],
    };
    window.localStorage.setItem(STORAGE_KEYS.workouts, JSON.stringify([old]));
    expect(getWorkoutLogs()[0]!.exercises[0]!.sets[0]!.kg).toBe(20);
    expect(getBestE1rm("ex-press-hombro-mancuernas")).toBe(24.7);
    // Guardado ya migrado: no se vuelve a dividir.
    expect(getWorkoutLogs()[0]!.exercises[0]!.sets[0]!.kg).toBe(20);
    expect(window.localStorage.getItem(STORAGE_KEYS.workouts)).toContain('"loadFormat":3');
  });

  it("un perfil nuevo no ha hecho el onboarding", () => {
    expect(getUserProfile().onboardingCompleted).toBe(false);
  });

  it("genera y guarda el mesociclo una sola vez", () => {
    seedProfile();
    const a = getActiveMesocycle();
    expect(a.template).toBe("torso-pierna");
    expect(getActiveMesocycle().id).toBe(a.id);
  });

  it("al completar una sesión avanza a la siguiente y se refleja en el plan", () => {
    seedProfile();
    expect(getTodayWorkout().title).toBe("Torso A");
    finishToday();
    expect(getTodayWorkout().title).toBe("Pierna A");

    const week1 = getMesocycle()[0]!;
    expect(week1.isCurrent).toBe(true);
    expect(week1.days.map((d) => [d.completed, !!d.isToday])).toEqual([
      [true, false],
      [false, true],
      [false, false],
      [false, false],
    ]);
  });

  it("muestra la última serie registrada en la siguiente sesión del ejercicio", () => {
    seedProfile();
    finishToday([{ kg: 82.5, reps: 7, rir: 2 }]);
    regenerateMesocycle(getUserProfile());
    expect(getTodayWorkout().exercises[0]!.lastSessionText).toBe("Última vez: 82,5 kg × 7 @ RIR 2");
  });

  it("calcula historial, PRs y mejores marcas a partir de los registros", () => {
    seedProfile();
    expect(getBestE1rm("ex-banca-barra")).toBe(100); // 1RM inicial
    finishToday();
    expect(getBestE1rm("ex-banca-barra")).toBe(114); // 90 × (1 + 8/30)
    expect(getE1rmHistory("banca")).toHaveLength(1);
    expect(getRecentPRs()[0]).toMatchObject({
      exerciseName: "Press Banca con Barra",
      e1rmKg: 114,
      deltaKg: 0,
    });
  });

  it("regenerar usa el historial real para las cargas", () => {
    seedProfile();
    const before = getActiveMesocycle().weeks[0]!.sessions[0]!.exercises[0]!.targetKg;
    finishToday([{ kg: 100, reps: 6, rir: 2 }]);
    const after = regenerateMesocycle(getUserProfile()).weeks[0]!.sessions[0]!.exercises[0]!;
    expect(after.targetKg).toBeGreaterThan(before);
  });

  it("detecta estancamiento con el historial real", () => {
    seedProfile();
    seedLogs(weeklyBenchLogs([95, 97.5, 99.5, 101, 102.5, 102.5, 102, 102.5]));
    expect(getStagnationAlert("banca")).toMatchObject({ weeksStalled: 3 });
    expect(getStagnationAlert("sentadilla")).toBeNull();
  });

  describe("deshacer el último entreno", () => {
    it("borra el registro, devuelve el plan y el XP y deja el entreno a medias", () => {
      seedProfile();
      const planBefore = JSON.stringify(getActiveMesocycle());
      const profileBefore = getUserProfile();
      const t0 = Date.now() - 3600_000;
      const { log } = finishToday([{ kg: 100, reps: 8, rir: 3 }], draftFor(t0, t0 + 1800_000));
      expect(JSON.stringify(getActiveMesocycle())).not.toBe(planBefore);
      expect(getUndoableWorkout()).toMatchObject({ title: log.title });

      const now = Date.now();
      const restored = undoLastWorkout(now);
      expect(restored).toEqual({
        xp: profileBefore.xp,
        level: profileBefore.level,
        nextLevelXp: profileBefore.nextLevelXp,
        hunterRank: profileBefore.hunterRank,
      });
      expect(getWorkoutLogs()).toHaveLength(0);
      expect(JSON.stringify(getActiveMesocycle())).toBe(planBefore);
      // El borrado se sube como registro eliminado.
      const meta = JSON.parse(window.localStorage.getItem("ironquest_sync_v1")!);
      expect(meta.dirty).toContain(`workouts/${log.id}`);

      // Cronómetro donde se quedó (30 min), la fecha original se conserva al volver a terminar.
      const draft = getWorkoutDraft(getTodayWorkout().id, now)!;
      expect(draft).toMatchObject({ currentIdx: 2, lastSetAt: now, completedAt: log.completedAt });
      expect(draft.lastSetAt! - draft.firstSetAt!).toBe(1800_000);
      expect(getUndoableWorkout()).toBeNull();
      expect(undoLastWorkout()).toBeNull();
    });

    it("solo el último entreno y durante 48 h", () => {
      seedProfile();
      const t0 = Date.now();
      finishToday(undefined, draftFor(t0, t0));
      expect(getUndoableWorkout(t0 + 47 * 3600_000)).not.toBeNull();
      expect(getUndoableWorkout(t0 + 49 * 3600_000)).toBeNull();

      finishToday(); // otro entreno después (sin copia para deshacer)
      expect(getUndoableWorkout()).toBeNull();
    });

    it("no se deshace si el plan cambió después", () => {
      seedProfile();
      finishToday(undefined, draftFor(Date.now(), Date.now()));
      regenerateMesocycle(getUserProfile());
      expect(undoLastWorkout()).toBeNull();
      expect(getWorkoutLogs()).toHaveLength(1);
    });
  });

  describe("completeWorkout", () => {
    const sessionsWith = (exerciseId: string) =>
      getActiveMesocycle()
        .weeks.flatMap((w) => w.sessions)
        .flatMap((sess) => sess.exercises.filter((e) => e.exerciseId === exerciseId));

    it("aplica la progresión a las sesiones futuras del ejercicio", () => {
      seedProfile();
      const before = sessionsWith("ex-banca-barra").map((e) => e.targetKg);
      const workout = getTodayWorkout();
      const bench = workout.exercises[0]!; // 3 × 5-7 @ RIR 3 · 77,5 kg
      const { summary } = completeWorkout({
        workout,
        durationSeconds: 3000,
        exercises: workout.exercises.map((pe, i) => ({
          exerciseId: pe.exerciseId,
          plannedExerciseId: pe.exerciseId,
          sets:
            i === 0
              ? Array.from({ length: 3 }, () => ({ kg: bench.targetKg, reps: 7, rir: 3 }))
              : [],
        })),
        profile: getUserProfile(),
      });

      expect(summary.progressions).toEqual([
        {
          exerciseName: "Press Banca con Barra",
          exerciseId: "ex-banca-barra",
          decision: "increase-load",
          nextKg: 80,
          nextTargetReps: 5,
        },
      ]);
      const after = sessionsWith("ex-banca-barra").map((e) => e.targetKg);
      expect(after[0]).toBe(before[0]); // la sesión hecha no cambia
      after.slice(1).forEach((kg, i) => expect(kg).toBe(before[i + 1]! + 2.5));
    });

    it("si a tu ritmo te sobra tiempo, rellena las próximas sesiones y lo avisa", () => {
      seedProfile();
      const set = { kg: 60, reps: 5, rir: 2, e1rm: 70, isPr: false };
      seedLogs(
        [1, 2, 3].map((i) => ({
          id: `fast-${i}`,
          sessionId: `old-${i}`,
          mesocycleId: "old",
          title: "",
          completedAt: new Date(Date.now() - i * 86400000).toISOString(),
          durationSeconds: 35 * 60,
          xpEarned: 0,
          loadFormat: 3,
          exercises: [
            {
              exerciseId: "ex-remo-barra",
              plannedExerciseId: "ex-remo-barra",
              sets: Array.from({ length: 15 }, () => set),
            },
          ],
        })),
      );
      const workout = getTodayWorkout();
      const { summary } = completeWorkout({
        workout,
        durationSeconds: 35 * 60,
        exercises: workout.exercises.map((pe) => ({
          exerciseId: pe.exerciseId,
          plannedExerciseId: pe.exerciseId,
          sets: Array.from({ length: 3 }, () => ({ kg: pe.targetKg, reps: 5, rir: 2 })),
        })),
        profile: getUserProfile(),
      });
      expect(summary.timeFit?.sessionMinutes).toBe(60);
      expect(summary.timeFit!.nextSessionMinutes).toBeLessThanOrEqual(55);
      const next = getTodayWorkout();
      const sets = next.exercises.reduce((a, e) => a + e.sets, 0);
      expect(sets).toBeGreaterThan(15);
    });

    it("las series de más no frenan la progresión", () => {
      seedProfile();
      const bench = getTodayWorkout().exercises[0]!; // 3 × 5-7 @ RIR 3
      const planned = Array.from({ length: 3 }, () => ({ kg: bench.targetKg, reps: 7, rir: 3 }));
      const { summary, log } = finishToday([...planned, { kg: bench.targetKg, reps: 4, rir: 0 }]);
      expect(summary.progressions[0]).toMatchObject({ decision: "increase-load", nextKg: 80 });
      expect(log.exercises[0]!.sets).toHaveLength(4);
    });

    it("un ejercicio añadido se registra como extra y no cambia el plan", () => {
      seedProfile();
      const before = sessionsWith("ex-peso-muerto").map((e) => e.targetKg);
      expect(before.length).toBeGreaterThan(0);
      const extra = planExtraExercise("ex-peso-muerto")!;
      expect(extra.targetKg).toBe(before[0]); // la carga de su próxima aparición
      const workout = getTodayWorkout();
      const { summary, log } = completeWorkout({
        workout,
        durationSeconds: 3000,
        exercises: [...workout.exercises, extra].map((pe) => ({
          exerciseId: pe.exerciseId,
          plannedExerciseId: pe.exerciseId,
          sets: pe === extra ? [{ kg: pe.targetKg, reps: 12, rir: 4 }] : [],
        })),
        profile: getUserProfile(),
      });
      expect(summary.progressions).toEqual([]);
      expect(summary.completedSets).toBe(1);
      expect(log.exercises).toEqual([
        expect.objectContaining({ exerciseId: "ex-peso-muerto", extra: true }),
      ]);
      expect(sessionsWith("ex-peso-muerto").map((e) => e.targetKg)).toEqual(before);
    });

    it("buscar «tríceps» encuentra también los que no lo llevan en el nombre", () => {
      seedProfile();
      const names = searchAvailableExercises({ query: "tríceps" }).map((e) => e.name);
      expect(names).toContain("Press Francés con Barra Z");
      expect(names).toContain("Extensión de Tríceps en Polea");
    });

    it("estima la carga de un extra que no está en el plan", () => {
      seedProfile();
      const planned = new Set(
        getActiveMesocycle().weeks.flatMap((w) =>
          w.sessions.flatMap((x) => x.exercises.map((e) => e.exerciseId)),
        ),
      );
      const other = searchAvailableExercises({ muscle: "Brazos" }).find((e) => !planned.has(e.id))!;
      const extra = planExtraExercise(other.id)!;
      expect(extra).toMatchObject({ sets: 2, targetRir: 2 });
      expect(extra.targetKg).toBeGreaterThan(0);
      expect(planExtraExercise("no-existe")).toBeNull();
    });

    it("no progresa un ejercicio sustituido", () => {
      seedProfile();
      const workout = getTodayWorkout();
      const { summary } = completeWorkout({
        workout,
        durationSeconds: 3000,
        exercises: [
          {
            exerciseId: "ex-press-inclinado",
            plannedExerciseId: "ex-banca-barra",
            sets: [{ kg: 65, reps: 7, rir: 3 }],
          },
        ],
        profile: getUserProfile(),
      });
      expect(summary.progressions).toEqual([]);
    });

    it("marca PRs contra el mejor histórico y suma XP", () => {
      seedProfile({ xp: 450, level: 1, nextLevelXp: 500 });
      const { summary, profilePatch, log } = finishToday([
        { kg: 90, reps: 6, rir: 2 }, // 114 > 100 (1RM inicial) → PR
        { kg: 80, reps: 6, rir: 2 }, // 101,3 < 114 → no
      ]);
      expect(log.exercises[0]!.sets.map((x) => x.isPr)).toEqual([true, false]);
      expect(summary.prNames).toEqual(["Press Banca con Barra"]);
      expect(summary.xpEarned).toBe(100 + 2 * 5 + 50);
      expect(summary.leveledUp).toBe(true);
      expect(profilePatch).toEqual({ xp: 110, level: 2, nextLevelXp: 600, hunterRank: "Rango E" });
    });

    it("tras 4 sesiones sin mejorar en un ejercicio aplica una descarga y la marca en el registro", () => {
      seedProfile();
      const results = [];
      for (let i = 0; i < 16 && results.length < 4; i++) {
        const workout = getTodayWorkout();
        const first = workout.exercises[0]!;
        const isBench = first.exerciseId === "ex-banca-barra";
        const res = finishToday(
          isBench ? [{ kg: 80, reps: 3, rir: 2 }] : [{ kg: 60, reps: 6, rir: 2 }],
        );
        if (isBench && !res.log.deload) results.push(res);
      }
      expect(results).toHaveLength(4);
      results
        .slice(0, 3)
        .forEach((r) => expect(r.summary.progressions[0]?.plateauBreak).toBeUndefined());
      const last = results[3]!;
      expect(last.summary.progressions[0]?.plateauBreak?.kind).toBe("descarga");
      expect(last.summary.progressions[0]?.nextKg).toBe(72.5);
      expect(last.log.exercises[0]?.plateauBreak).toBe("descarga");
      const next = sessionsWith("ex-banca-barra").find((e) => e.note);
      expect(next?.note).toMatch(/estancamiento/);
    });

    it("al terminar el mesociclo genera el siguiente", () => {
      seedProfile({ goal: "recomposicion", daysPerWeek: 2 }); // 4 semanas × 2 = 8 sesiones
      const first = getActiveMesocycle().id;
      let last;
      for (let i = 0; i < 8; i++) last = finishToday([{ kg: 60, reps: 6, rir: 2 }]);
      expect(last!.summary.mesocycleCompleted).toBe(true);
      expect(getActiveMesocycle().id).not.toBe(first);
      expect(getTodayWorkout().questCode).toBe("MISIÓN S1 · #1");
    });
  });
});
