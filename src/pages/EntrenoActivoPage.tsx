import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  Info,
  Equal,
  Flame,
  Minus,
  Plus,
  RefreshCw,
  Shuffle,
  Timer,
  Trash2,
  TrendingDown,
  TrendingUp,
  Trophy,
  Undo2,
  X,
} from "lucide-react";
import { useApp } from "@/components/AppContext";
import { AddExerciseSheet } from "@/components/AddExerciseSheet";
import { ExerciseGuideSheet } from "@/components/ExerciseGuideSheet";
import { ExerciseThumb } from "@/components/ExerciseThumb";
import { PlateLoadBar } from "@/components/PlateLoadBar";
import { RestTimerBar } from "@/components/RestTimerBar";
import { RirHelpSheet } from "@/components/RirHelpSheet";
import { RIR_HINTS } from "@/lib/rir";
import {
  calculateE1rm,
  formatLoad,
  formatWeight,
  getBestE1rm,
  getLoadInput,
  getExerciseById,
  getAlternatives,
  completeWorkout,
  getPlateLoad,
  getSessionWarmups,
  getTodayWorkout,
  getUndoableWorkout,
  planExtraExercise,
  substituteExercise,
  undoLastWorkout,
} from "@/services/strengthService";
import { parseRepRange } from "@/engine/progression";
import { useWakeLock } from "@/hooks/useWakeLock";
import { playRestAlert, unlockRestAlert } from "@/lib/restAlert";
import {
  clearWorkoutDraft,
  getWorkoutDraft,
  saveWorkoutDraft,
  type WorkoutDraft,
} from "@/services/workoutDraftService";
import type {
  ActiveSetRow,
  Exercise,
  PlannedExercise,
  ProgressionNote,
  WorkoutSummary,
} from "@/types";

const RIR_OPTIONS = [0, 1, 2, 3, 4] as const;
const seriesText = (n: number) => `${n} ${n === 1 ? "serie" : "series"}`;
/** Tiempo que se cuenta tras la última serie al terminar. */
const FINISH_GRACE_SEC = 180;

const PROGRESSION_META: Record<
  ProgressionNote["decision"],
  { icon: typeof TrendingUp; color: string }
> = {
  "increase-load": { icon: TrendingUp, color: "text-success" },
  "add-rep": { icon: Plus, color: "text-primary" },
  hold: { icon: Equal, color: "text-muted-foreground" },
  "decrease-load": { icon: TrendingDown, color: "text-destructive" },
};

function buildInitialSets(planned: PlannedExercise): ActiveSetRow[] {
  const reps = planned.targetReps ?? parseRepRange(planned.repRange).min;
  return Array.from({ length: planned.sets }, (_, idx) => ({
    id: `set-${idx + 1}`,
    setNumber: idx + 1,
    kg: planned.targetKg,
    reps,
    // Sin marcar a propósito: si saliera el objetivo, se daría por bueno sin pensarlo y la progresión fallaría.
    rir: null,
    completed: false,
    isPr: false,
    e1rm: calculateE1rm(planned.targetKg, reps, planned.targetRir),
  }));
}

/** Serie de más, con el peso y reps de la última. */
function nextSet(list: ActiveSetRow[], planned: PlannedExercise): ActiveSetRow {
  const base = list.at(-1) ?? buildInitialSets({ ...planned, sets: 1 })[0]!;
  return {
    ...base,
    id: `set-${list.length + 1}`,
    setNumber: list.length + 1,
    rir: null,
    completed: false,
    isPr: false,
  };
}

export function EntrenoActivoPage() {
  const { profile, setView, startWorkout, updateProfile, workoutStartIdx } = useApp();
  const [workout] = useState(() => getTodayWorkout());
  // Entreno a medias en este dispositivo: se retoma tal cual (series, ejercicio y temporizadores).
  const [draft] = useState(() => getWorkoutDraft(workout.id));

  // Plan efectivo por ejercicio (cambia al sustituir); workout.exercises guarda el original.
  const [plannedList, setPlannedList] = useState<PlannedExercise[]>(
    () => draft?.plannedList ?? workout.exercises,
  );
  const [currentIdx, setCurrentIdx] = useState(() => {
    const idx = workoutStartIdx ?? draft?.currentIdx ?? 0;
    return idx >= 0 && idx < plannedList.length ? idx : 0;
  });
  const [setsByExercise, setSetsByExercise] = useState<Record<number, ActiveSetRow[]>>(() => {
    if (draft) return draft.setsByExercise;
    const map: Record<number, ActiveSetRow[]> = {};
    workout.exercises.forEach((planned, idx) => {
      map[idx] = buildInitialSets(planned);
    });
    return map;
  });

  // Cronómetro y descanso por marcas de tiempo: siguen corriendo aunque salgas de la pantalla.
  const [startedAt] = useState(() => draft?.startedAt ?? Date.now());
  // El cronómetro arranca con la primera serie (incluido calentamiento): abrir el entreno para mirarlo
  // horas antes no cuenta. Borradores antiguos sin este dato: desde que se abrió si ya había series.
  const [firstSetAt, setFirstSetAt] = useState<number | null>(() =>
    draft
      ? (draft.firstSetAt ??
        (Object.values(draft.setsByExercise).some((l) => l.some((r) => r.completed))
          ? draft.startedAt
          : null))
      : null,
  );
  const [lastSetAt, setLastSetAt] = useState<number | null>(() => draft?.lastSetAt ?? null);
  const markActivity = () => {
    const t = Date.now();
    setFirstSetAt((prev) => prev ?? t);
    setLastSetAt(t);
  };
  const [restEndsAt, setRestEndsAt] = useState<number | null>(() => draft?.restEndsAt ?? null);
  const [now, setNow] = useState(() => Date.now());
  const elapsedSeconds = firstSetAt ? Math.max(0, Math.floor((now - firstSetAt) / 1000)) : 0;
  const restSeconds = restEndsAt ? Math.max(0, Math.ceil((restEndsAt - now) / 1000)) : 0;
  const setRestSeconds = (seconds: number) =>
    setRestEndsAt(seconds > 0 ? Date.now() + seconds * 1000 : null);
  // Series de aproximación hechas por ejercicio (índices). Solo guía: no se registran.
  const warmups = useMemo(() => getSessionWarmups(plannedList), [plannedList]);
  const [warmupDone, setWarmupDone] = useState<Record<number, number[]>>(
    () => draft?.warmupDone ?? {},
  );
  const [showSwapModal, setShowSwapModal] = useState(false);
  const [showRirHelp, setShowRirHelp] = useState(false);
  const [showAddExercise, setShowAddExercise] = useState(false);
  const [guideId, setGuideId] = useState<string | null>(null);
  const [summary, setSummary] = useState<WorkoutSummary | null>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);

  useEffect(() => {
    if (summary) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [summary]);

  // Pantalla siempre encendida durante el entreno.
  useWakeLock(!summary);

  // Fin del descanso: aviso (si acaba de terminar, no al retomar un borrador antiguo) y se cierra la barra.
  useEffect(() => {
    if (restEndsAt === null || now < restEndsAt) return;
    if (now - restEndsAt < 5000) playRestAlert();
    setRestEndsAt(null);
  }, [now, restEndsAt]);

  const currentDraft = (): WorkoutDraft => ({
    workoutId: workout.id,
    plannedList,
    currentIdx,
    setsByExercise,
    startedAt,
    firstSetAt,
    lastSetAt,
    restEndsAt,
    warmupDone,
    ...(draft?.completedAt ? { completedAt: draft.completedAt } : {}),
  });

  useEffect(() => {
    if (summary) return;
    saveWorkoutDraft(currentDraft());
    // currentDraft solo lee estas dependencias.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    summary,
    workout.id,
    plannedList,
    currentIdx,
    setsByExercise,
    startedAt,
    firstSetAt,
    lastSetAt,
    restEndsAt,
    warmupDone,
  ]);

  // Los ejercicios añadidos hoy van detrás de los del plan.
  const isExtraExercise = currentIdx >= workout.exercises.length;
  const originalPlanned = workout.exercises[currentIdx] ?? plannedList[currentIdx];
  const currentPlanned = plannedList[currentIdx];
  const currentExercise = currentPlanned ? getExerciseById(currentPlanned.exerciseId) : undefined;
  const loadInput = getLoadInput(currentPlanned?.exerciseId ?? "", profile.unit);
  const currentSets = setsByExercise[currentIdx] ?? [];
  const currentWarmups = warmups[currentIdx] ?? [];
  const currentWarmupDone = warmupDone[currentIdx] ?? [];

  const toggleWarmup = (i: number) => {
    const done = currentWarmupDone.includes(i);
    setWarmupDone((prev) => ({
      ...prev,
      [currentIdx]: done
        ? (prev[currentIdx] ?? []).filter((x) => x !== i)
        : [...(prev[currentIdx] ?? []), i],
    }));
    if (!done) {
      markActivity();
      unlockRestAlert();
      setRestSeconds(60);
    }
  };

  const updateSet = (setIdx: number, updater: (row: ActiveSetRow) => ActiveSetRow) => {
    setSetsByExercise((prev) => {
      const list = prev[currentIdx] ?? [];
      const nextList = list.map((row, i) => (i === setIdx ? updater(row) : row));
      return { ...prev, [currentIdx]: nextList };
    });
  };

  const toggleSetDone = (setIdx: number) => {
    const row = currentSets[setIdx];
    if (!row || !currentExercise || row.rir === null) return;
    const nowCompleted = !row.completed;
    const e1rm = calculateE1rm(row.kg, row.reps, row.rir);
    const best = getBestE1rm(currentExercise.id);
    const isPr = nowCompleted && best > 0 && e1rm > best;

    updateSet(setIdx, (r) => ({
      ...r,
      completed: nowCompleted,
      e1rm,
      isPr,
    }));

    if (nowCompleted) {
      markActivity();
      unlockRestAlert();
      setRestSeconds(currentExercise.defaultRestSec);
    }
  };

  const addSet = (exerciseIdx: number) => {
    const planned = plannedList[exerciseIdx];
    if (!planned) return;
    setSetsByExercise((prev) => {
      const list = prev[exerciseIdx] ?? [];
      return { ...prev, [exerciseIdx]: [...list, nextSet(list, planned)] };
    });
  };

  /** Quita una serie de más sin hacer y renumera las siguientes. */
  const removeSet = (setIdx: number) => {
    setSetsByExercise((prev) => ({
      ...prev,
      [currentIdx]: (prev[currentIdx] ?? [])
        .filter((_, i) => i !== setIdx)
        .map((row, i) => ({ ...row, id: `set-${i + 1}`, setNumber: i + 1 })),
    }));
  };

  const addExercise = (exerciseId: string) => {
    setShowAddExercise(false);
    window.scrollTo({ top: 0 });
    const existing = plannedList.findIndex((p) => p.exerciseId === exerciseId);
    if (existing >= 0) {
      addSet(existing);
      setCurrentIdx(existing);
      return;
    }
    const planned = planExtraExercise(exerciseId);
    if (!planned) return;
    const idx = plannedList.length;
    setPlannedList((prev) => [...prev, planned]);
    setSetsByExercise((prev) => ({ ...prev, [idx]: buildInitialSets(planned) }));
    setCurrentIdx(idx);
  };

  /** Quita el ejercicio añadido actual (sin series hechas) y recoloca los que van detrás. */
  const removeExtraExercise = () => {
    if (!isExtraExercise) return;
    const without = <T,>(map: Record<number, T>): Record<number, T> =>
      Object.fromEntries(
        Object.entries(map)
          .map(([k, v]) => [Number(k), v] as const)
          .filter(([k]) => k !== currentIdx)
          .map(([k, v]) => [k > currentIdx ? k - 1 : k, v]),
      );
    setPlannedList((prev) => prev.filter((_, i) => i !== currentIdx));
    setSetsByExercise(without);
    setWarmupDone(without);
    setCurrentIdx(currentIdx - 1);
  };

  const handleSwapExercise = (newExerciseId: string) => {
    if (!originalPlanned) return;
    // Siempre desde el original: volver a él recupera exactamente su carga.
    const next = substituteExercise(originalPlanned, newExerciseId);
    setPlannedList((prev) => prev.map((p, i) => (i === currentIdx ? next : p)));
    setSetsByExercise((prev) => ({
      ...prev,
      [currentIdx]: (prev[currentIdx] ?? []).map((row) =>
        row.completed
          ? row
          : {
              ...row,
              kg: next.targetKg,
              isPr: false,
              e1rm: calculateE1rm(next.targetKg, row.reps, row.rir ?? next.targetRir),
            },
      ),
    }));
    setShowSwapModal(false);
    setGuideId(null);
  };

  const finishWorkout = () => {
    setConfirmFinish(false);
    const draftAtFinish = currentDraft();
    // Si se pulsa «Terminar» mucho después de la última serie (se olvidó), ese hueco no cuenta.
    const activeSeconds =
      firstSetAt && lastSetAt ? Math.floor((lastSetAt - firstSetAt) / 1000) + FINISH_GRACE_SEC : 0;
    const durationSeconds = Math.max(Math.min(elapsedSeconds, activeSeconds), 60);
    const exercises = plannedList.map((planned, idx) => ({
      exerciseId: planned.exerciseId,
      plannedExerciseId: workout.exercises[idx]?.exerciseId ?? planned.exerciseId,
      sets: (setsByExercise[idx] ?? [])
        .filter((row) => row.completed && row.rir !== null)
        .map(({ kg, reps, rir }) => ({ kg, reps, rir: rir ?? 0 })),
    }));

    setRestSeconds(0);
    clearWorkoutDraft();
    if (exercises.every((ex) => ex.sets.length === 0)) {
      // Sin series no se registra nada: la misión sigue pendiente.
      setSummary({
        workoutTitle: workout.title,
        totalVolumeKg: 0,
        completedSets: 0,
        prsCount: 0,
        prNames: [],
        durationSeconds,
        xpEarned: 0,
        leveledUp: false,
        newLevel: profile.level,
        newRank: profile.hunterRank,
        progressions: [],
        mesocycleCompleted: false,
      });
      return;
    }

    const result = completeWorkout({
      workout,
      durationSeconds,
      exercises,
      profile,
      draft: { ...draftAtFinish, restEndsAt: null },
    });
    updateProfile(result.profilePatch);
    setSummary(result.summary);
  };

  const reopenWorkout = () => {
    const restored = undoLastWorkout();
    if (!restored) return;
    updateProfile(restored);
    startWorkout();
  };

  if (summary) {
    const mins = Math.floor(summary.durationSeconds / 60);
    const canUndo = summary.completedSets > 0 && getUndoableWorkout() !== null;
    return (
      <div className="flex min-h-dvh flex-col justify-between px-4 py-8">
        <div className="space-y-5">
          <div className="text-center">
            <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-2xl border border-gold/50 bg-gold/15 text-gold">
              <Trophy className="h-8 w-8" />
            </div>
            <p className="font-display text-xs font-bold uppercase tracking-widest text-primary">
              {summary.completedSets > 0
                ? `MISIÓN COMPLETADA · +${summary.xpEarned} XP`
                : "MISIÓN SIN REGISTRAR"}
            </p>
            <h1 className="mt-1 font-display text-3xl font-bold text-foreground">
              {summary.workoutTitle}
            </h1>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="system-panel rounded-2xl p-3.5 text-center">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Volumen</p>
              <p className="tabular-nums-display mt-1 text-xl font-bold text-foreground">
                {formatWeight(summary.totalVolumeKg, profile.unit)}
              </p>
            </div>
            <div className="system-panel rounded-2xl p-3.5 text-center">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">PRs</p>
              <p className="tabular-nums-display mt-1 text-xl font-bold text-gold">
                {summary.prsCount}
              </p>
            </div>
            <div className="system-panel rounded-2xl p-3.5 text-center">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Duración</p>
              <p className="tabular-nums-display mt-1 text-xl font-bold text-primary">{mins} min</p>
            </div>
          </div>

          {summary.prNames.length > 0 && (
            <div className="rounded-2xl border border-gold/40 bg-gold/10 p-4">
              <p className="font-display text-sm font-bold text-gold">
                🏆 Nuevos Récords Personales
              </p>
              <ul className="mt-2 space-y-1 text-sm text-foreground">
                {summary.prNames.map((name) => (
                  <li key={name}>• {name}</li>
                ))}
              </ul>
            </div>
          )}

          {summary.leveledUp && (
            <div
              role="status"
              className="rounded-2xl border border-primary/50 bg-primary/10 p-4 text-center system-glow"
            >
              <p className="font-display text-lg font-bold text-primary">
                ¡Subes a nivel {summary.newLevel}!
              </p>
              <p className="text-sm text-muted-foreground">{summary.newRank}</p>
            </div>
          )}

          {summary.timeFit && (
            <div role="status" className="rounded-2xl border border-primary/40 bg-primary/10 p-4">
              <p className="flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wider text-primary">
                <Timer className="h-4 w-4" />
                Aprovechamos tu tiempo
              </p>
              <p className="mt-2 text-sm text-secondary-foreground">
                A tu ritmo te sobraban minutos: las próximas sesiones suben a unos{" "}
                {summary.timeFit.nextSessionMinutes} min de tus {summary.timeFit.sessionMinutes},
                con más series en los básicos y algún accesorio.
              </p>
            </div>
          )}

          {summary.progressions.some((p) => p.plateauBreak) && (
            <div role="status" className="rounded-2xl border border-gold/50 bg-gold/10 p-4">
              <p className="flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wider text-gold">
                <Shuffle className="h-4 w-4" />
                Rompemos el estancamiento
              </p>
              <ul className="mt-2 space-y-2.5 text-sm">
                {summary.progressions
                  .filter((p) => p.plateauBreak)
                  .map((p) => (
                    <li key={p.exerciseName}>
                      <span className="font-semibold text-foreground">{p.exerciseName}</span>
                      <span className="text-secondary-foreground">
                        {" "}
                        · {p.plateauBreak?.message}
                      </span>
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {summary.progressions.length > 0 && (
            <div className="system-panel rounded-2xl p-4">
              <p className="font-display text-sm font-bold uppercase tracking-wider text-foreground">
                Próxima sesión
              </p>
              <ul className="mt-2 space-y-2">
                {summary.progressions.map((p) => {
                  const meta = PROGRESSION_META[p.decision];
                  return (
                    <li key={p.exerciseName} className="flex items-center gap-2.5 text-sm">
                      <meta.icon className={`h-4 w-4 shrink-0 ${meta.color}`} />
                      <span className="min-w-0 flex-1 truncate text-foreground">
                        {p.exerciseName}
                      </span>
                      <span className={`shrink-0 font-semibold ${meta.color}`}>
                        {formatLoad(
                          p.nextKg,
                          profile.unit,
                          p.exerciseId ? getExerciseById(p.exerciseId) : undefined,
                        )}{" "}
                        × {p.nextTargetReps}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {summary.mesocycleCompleted && (
            <div role="status" className="rounded-2xl border border-success/50 bg-success/10 p-4">
              <p className="font-display text-sm font-bold text-success">Mesociclo completado</p>
              <p className="mt-1 text-sm text-foreground">
                Hemos generado tu siguiente mesociclo con tus nuevas marcas.
              </p>
            </div>
          )}
        </div>

        <div className="mt-8 space-y-2.5">
          <button
            type="button"
            onClick={() => setView("progreso")}
            className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl bg-primary font-display text-lg font-bold text-primary-foreground system-glow"
          >
            <BarChart3 className="h-5 w-5" />
            Ver progreso
          </button>
          <button
            type="button"
            onClick={() => setView("hoy")}
            className="flex min-h-[52px] w-full items-center justify-center rounded-xl border border-border bg-surface font-display text-base font-bold text-foreground"
          >
            Volver a Hoy
          </button>
          {canUndo && (
            <button
              type="button"
              onClick={reopenWorkout}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl font-display text-sm font-bold text-muted-foreground"
            >
              <Undo2 className="h-4 w-4" />
              Deshacer: aún no había terminado
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!currentExercise || !currentPlanned) return null;

  const originalExercise = originalPlanned
    ? getExerciseById(originalPlanned.exerciseId)
    : undefined;
  const swapOptions = [
    currentExercise,
    ...(originalExercise && originalExercise.id !== currentExercise.id ? [originalExercise] : []),
    ...getAlternatives(originalPlanned?.exerciseId ?? currentExercise.id).filter(
      (e) => e.id !== currentExercise.id,
    ),
  ];
  const basePattern = (originalExercise ?? currentExercise).pattern;
  const swapGroups: { title: string; items: Exercise[] }[] = [
    { title: "Mismo movimiento", items: swapOptions.filter((e) => e.pattern === basePattern) },
    { title: "Mismo músculo", items: swapOptions.filter((e) => e.pattern !== basePattern) },
  ].filter((g) => g.items.length > 0);
  const projectedKg = (exerciseId: string) =>
    exerciseId === currentExercise.id
      ? currentPlanned.targetKg
      : originalPlanned
        ? substituteExercise(originalPlanned, exerciseId).targetKg
        : currentPlanned.targetKg;
  const elapsedMins = Math.floor(elapsedSeconds / 60);
  const elapsedSecs = elapsedSeconds % 60;
  const allRows = Object.values(setsByExercise).flat();
  const doneSets = allRows.filter((r) => r.completed).length;
  const pendingSets = allRows.length - doneSets;
  // Las series del plan no se quitan; las de más, mientras no estén hechas.
  const fixedSets = isExtraExercise ? 1 : currentPlanned.sets;

  return (
    <div className="flex min-h-dvh flex-col pb-28">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-background/95 px-4 py-3 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setView("hoy")}
          aria-label="Salir del entreno"
          className="grid h-12 w-12 place-items-center rounded-xl border border-border bg-surface text-foreground"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="text-center">
          <p className="font-display text-xs font-bold uppercase tracking-wider text-primary">
            Ejercicio {currentIdx + 1} de {plannedList.length}
          </p>
          <p className="tabular-nums-display text-sm font-semibold text-muted-foreground">
            {elapsedMins}:{elapsedSecs.toString().padStart(2, "0")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmFinish(true)}
          className="min-h-[48px] rounded-xl border border-primary/50 bg-primary/15 px-3.5 font-display text-sm font-bold text-primary"
        >
          Terminar
        </button>
      </header>

      <div className="space-y-4 px-4 py-4">
        <section className="system-panel rounded-2xl p-4">
          <div className="flex items-start gap-3">
            <ExerciseThumb exerciseId={currentExercise.id} className="h-14 w-16" />
            <div className="min-w-0">
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                {currentExercise.muscle}
              </span>
              <h1 className="mt-0.5 font-display text-2xl font-bold leading-tight text-foreground">
                {currentExercise.name}
              </h1>
              <p className="mt-1 text-xs font-medium text-muted-foreground">
                {currentPlanned.lastSessionText}
              </p>
              {currentPlanned.note && (
                <p className="mt-1 flex items-start gap-1 text-xs font-semibold text-gold">
                  <Shuffle className="mt-px h-3.5 w-3.5 shrink-0" />
                  {currentPlanned.note}
                </p>
              )}
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setGuideId(currentExercise.id)}
              className="flex min-h-[48px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-surface px-2 text-[13px] font-semibold text-foreground"
            >
              <BookOpen className="h-4 w-4 text-primary" />
              Técnica
            </button>
            <button
              type="button"
              onClick={() => setShowSwapModal(true)}
              className="flex min-h-[48px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-surface px-2 text-[13px] font-semibold text-foreground"
            >
              <RefreshCw className="h-4 w-4 text-primary" />
              Máquina ocupada
            </button>
          </div>
        </section>

        {currentWarmups.length > 0 && (
          <section
            aria-label="Calentamiento"
            className="rounded-2xl border border-gold/30 bg-gold/5 p-3.5"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-display text-sm font-bold text-gold">
                <Flame className="h-4 w-4" />
                CALENTAMIENTO
              </span>
              <span className="text-xs text-muted-foreground">No cuenta para el progreso</span>
            </div>
            <ul className="space-y-2">
              {currentWarmups.map((w, i) => {
                const done = currentWarmupDone.includes(i);
                return (
                  <li key={`${w.kg}-${w.reps}`}>
                    <button
                      type="button"
                      onClick={() => toggleWarmup(i)}
                      aria-pressed={done}
                      className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl border px-3 text-left text-sm font-semibold transition-colors active:scale-[0.98] ${
                        done
                          ? "border-success/50 bg-success/10 text-muted-foreground"
                          : "border-border bg-surface text-foreground"
                      }`}
                    >
                      <span
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-md border ${
                          done
                            ? "border-success bg-success text-success-foreground"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {done ? <Check className="h-4 w-4" /> : i + 1}
                      </span>
                      <span className="tabular-nums-display flex-1 text-base">
                        {formatLoad(w.kg, profile.unit, currentExercise)} × {w.reps}
                      </span>
                      {(() => {
                        const load =
                          profile.unit === "kg" ? getPlateLoad(currentExercise.id, w.kg) : null;
                        return load ? <PlateLoadBar load={load} compact /> : null;
                      })()}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="space-y-3">
          {currentSets.map((row, idx) => (
            <div
              key={row.id}
              className={`rounded-2xl border p-3.5 transition-all ${
                row.completed ? "border-success/50 bg-success/10" : "border-border bg-card"
              }`}
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="font-display text-sm font-bold text-foreground">
                  SERIE {row.setNumber}
                  {!isExtraExercise && idx >= fixedSets && (
                    <span className="ml-1.5 text-xs text-primary">EXTRA</span>
                  )}
                </span>
                {idx >= fixedSets && !row.completed ? (
                  <button
                    type="button"
                    onClick={() => removeSet(idx)}
                    aria-label={`Quitar serie ${row.setNumber}`}
                    className="-my-3 -mr-2 grid h-12 w-12 place-items-center text-muted-foreground"
                  >
                    <X className="h-5 w-5" />
                  </button>
                ) : row.isPr ? (
                  <span className="rounded-md border border-gold/50 bg-gold/20 px-2 py-0.5 font-display text-xs font-bold text-gold">
                    🏆 Nuevo PR · {row.e1rm} kg
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {row.rir === null
                      ? "Marca el RIR"
                      : `e1RM est. ${calculateE1rm(row.kg, row.reps, row.rir)} kg`}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-border bg-surface p-2">
                  <p className="mb-1 text-center text-[11px] font-semibold uppercase text-muted-foreground">
                    {loadInput.label === profile.unit ? `Peso (${profile.unit})` : loadInput.label}
                  </p>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      aria-label={`Restar ${loadInput.stepText}`}
                      onClick={() =>
                        updateSet(idx, (r) => ({
                          ...r,
                          kg: Math.max(0, Math.round((r.kg - loadInput.stepKg) * 100) / 100),
                        }))
                      }
                      className="grid h-12 w-11 shrink-0 place-items-center rounded-lg bg-card text-foreground active:scale-95"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="tabular-nums-display text-xl font-bold text-foreground">
                      {row.kg.toString().replace(".", ",")}
                    </span>
                    <button
                      type="button"
                      aria-label={`Sumar ${loadInput.stepText}`}
                      onClick={() =>
                        updateSet(idx, (r) => ({
                          ...r,
                          kg: Math.round((r.kg + loadInput.stepKg) * 100) / 100,
                        }))
                      }
                      className="grid h-12 w-11 shrink-0 place-items-center rounded-lg bg-card text-foreground active:scale-95"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-surface p-2">
                  <p className="mb-1 text-center text-[11px] font-semibold uppercase text-muted-foreground">
                    Reps
                  </p>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      aria-label="Restar 1 rep"
                      onClick={() =>
                        updateSet(idx, (r) => ({ ...r, reps: Math.max(1, r.reps - 1) }))
                      }
                      className="grid h-12 w-11 shrink-0 place-items-center rounded-lg bg-card text-foreground active:scale-95"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="tabular-nums-display text-xl font-bold text-foreground">
                      {row.reps}
                    </span>
                    <button
                      type="button"
                      aria-label="Sumar 1 rep"
                      onClick={() => updateSet(idx, (r) => ({ ...r, reps: r.reps + 1 }))}
                      className="grid h-12 w-11 shrink-0 place-items-center rounded-lg bg-card text-foreground active:scale-95"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {(() => {
                // Discos por lado (solo con barra y en kg: las máquinas van por peso total).
                const load =
                  profile.unit === "kg" ? getPlateLoad(currentExercise.id, row.kg) : null;
                return load ? <PlateLoadBar load={load} /> : null;
              })()}

              <div className="mt-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase text-muted-foreground">
                    RIR · reps que te quedaban
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowRirHelp(true)}
                    className="-my-2 flex min-h-[48px] items-center gap-1 px-1 text-xs font-semibold text-primary"
                  >
                    <Info className="h-3.5 w-3.5" />
                    ¿Qué es?
                  </button>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {RIR_OPTIONS.map((rirVal) => {
                    const active = row.rir === rirVal;
                    const isTarget = currentPlanned.targetRir === rirVal;
                    return (
                      <button
                        key={rirVal}
                        type="button"
                        onClick={() => updateSet(idx, (r) => ({ ...r, rir: rirVal }))}
                        aria-label={`RIR ${rirVal === 4 ? "4 o más" : rirVal}${isTarget ? " (objetivo)" : ""}`}
                        className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl border font-display text-sm font-bold leading-none transition-colors ${
                          active
                            ? "border-primary bg-primary/20 text-primary"
                            : "border-border bg-surface text-muted-foreground"
                        }`}
                      >
                        {rirVal === 4 ? "4+" : rirVal}
                        {isTarget && (
                          <span className="mt-1 text-[9px] font-semibold uppercase tracking-wide">
                            objetivo
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p
                  className={`mt-1.5 text-xs ${row.rir === null ? "font-semibold text-gold" : "text-muted-foreground"}`}
                >
                  {row.rir === null
                    ? `¿Cuántas reps te quedaban? Objetivo: ${currentPlanned.targetRir}. Sé sincero: con esto ajusta el peso.`
                    : row.completed
                      ? RIR_HINTS[row.rir]
                      : `${RIR_HINTS[row.rir]} Marca lo que te quedó de verdad.`}
                </p>
              </div>

              <button
                type="button"
                onClick={() => toggleSetDone(idx)}
                disabled={row.rir === null}
                className={`mt-3 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl font-display text-base font-bold transition-all active:scale-[0.98] ${
                  row.completed
                    ? "border border-success/50 bg-success text-success-foreground"
                    : row.rir === null
                      ? "border border-border bg-surface text-muted-foreground"
                      : "bg-primary text-primary-foreground"
                }`}
              >
                <Check className="h-5 w-5" />
                {row.completed ? "Serie completada" : row.rir === null ? "Marca el RIR" : "Hecho"}
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => addSet(currentIdx)}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/50 font-display text-base font-bold text-primary active:scale-[0.98]"
          >
            <Plus className="h-5 w-5" />
            Añadir serie
          </button>
          {isExtraExercise && !currentSets.some((r) => r.completed) && (
            <button
              type="button"
              onClick={removeExtraExercise}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold text-muted-foreground"
            >
              <Trash2 className="h-4 w-4" />
              Quitar este ejercicio
            </button>
          )}
        </section>

        <div className="flex items-center gap-2.5 pt-2">
          <button
            type="button"
            disabled={currentIdx === 0}
            onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
            className="flex min-h-[52px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface font-display text-sm font-bold text-foreground disabled:opacity-40"
          >
            <ArrowLeft className="h-4 w-4" />
            Anterior
          </button>
          {currentIdx < plannedList.length - 1 ? (
            <button
              type="button"
              onClick={() => setCurrentIdx((i) => i + 1)}
              className="flex min-h-[52px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-primary/50 bg-primary/15 font-display text-sm font-bold text-primary"
            >
              Siguiente
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmFinish(true)}
              className="flex min-h-[52px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-primary font-display text-sm font-bold text-primary-foreground system-glow"
            >
              Finalizar misión
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowAddExercise(true)}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface font-display text-sm font-bold text-foreground"
        >
          <Plus className="h-4 w-4 text-primary" />
          Añadir otro ejercicio
        </button>
      </div>

      <RestTimerBar
        secondsLeft={restSeconds}
        onAdd30={() => setRestSeconds(restSeconds + 30)}
        onSkip={() => setRestSeconds(0)}
      />

      {confirmFinish && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-background/80 backdrop-blur-sm"
          onClick={() => setConfirmFinish(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="finish-title"
            aria-describedby="finish-desc"
            onClick={(e) => e.stopPropagation()}
            className="system-panel w-full max-w-[390px] space-y-4 rounded-t-2xl p-5"
          >
            <h2 id="finish-title" className="font-display text-xl font-bold text-foreground">
              ¿Terminar el entreno?
            </h2>
            <p id="finish-desc" className="text-sm text-secondary-foreground">
              {doneSets === 0
                ? "No has marcado ninguna serie: no se guardará nada y la misión seguirá pendiente."
                : pendingSets > 0
                  ? `Llevas ${seriesText(doneSets)} y te quedan ${pendingSets} sin marcar. Se guarda lo hecho y se ajusta la próxima sesión.`
                  : `Has hecho ${doneSets === 1 ? "la serie" : `las ${doneSets} series`}. Se guarda y se ajusta la próxima sesión.`}
            </p>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setConfirmFinish(false)}
                className="flex min-h-[56px] w-full items-center justify-center rounded-xl bg-primary font-display text-lg font-bold text-primary-foreground system-glow"
              >
                Seguir entrenando
              </button>
              <button
                type="button"
                onClick={finishWorkout}
                className="flex min-h-[52px] w-full items-center justify-center rounded-xl border border-border bg-surface font-display text-base font-bold text-foreground"
              >
                Sí, terminar
              </button>
            </div>
          </div>
        </div>
      )}

      {showSwapModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-background/80 backdrop-blur-sm"
          onClick={() => setShowSwapModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="swap-title"
            onClick={(e) => e.stopPropagation()}
            className="system-panel max-h-[85dvh] w-full max-w-[390px] overflow-y-auto rounded-t-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-card/95 px-4 py-3 backdrop-blur-md">
              <div className="min-w-0">
                <h2 id="swap-title" className="font-display text-lg font-bold text-foreground">
                  Cambiar ejercicio
                </h2>
                <p className="text-xs text-muted-foreground">
                  {currentExercise.muscle} · el peso se recalcula solo
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSwapModal(false)}
                aria-label="Cerrar"
                className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 px-4 pb-6 pt-3">
              {swapGroups.map((group) => (
                <section key={group.title}>
                  <h3 className="mb-2 font-display text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {group.title}
                  </h3>
                  <ul className="space-y-2">
                    {group.items.map((alt) => {
                      const selected = alt.id === currentExercise.id;
                      return (
                        <li key={alt.id} className="flex items-stretch gap-2">
                          <button
                            type="button"
                            onClick={() => handleSwapExercise(alt.id)}
                            className={`flex min-h-[56px] min-w-0 flex-1 items-center gap-2.5 rounded-xl border p-2 text-left text-sm font-semibold ${
                              selected
                                ? "border-primary bg-primary/15 text-primary"
                                : "border-border bg-surface text-foreground"
                            }`}
                          >
                            <ExerciseThumb exerciseId={alt.id} className="h-10 w-12" />
                            <span className="min-w-0 flex-1">{alt.name}</span>
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {formatLoad(projectedKg(alt.id), profile.unit, alt)}
                            </span>
                            {selected && <Check className="h-4 w-4 shrink-0" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => setGuideId(alt.id)}
                            aria-label={`Ver técnica de ${alt.name}`}
                            className="grid w-12 shrink-0 place-items-center rounded-xl border border-border bg-surface text-muted-foreground"
                          >
                            <Info className="h-5 w-5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}

      {showAddExercise && (
        <AddExerciseSheet
          inSession={plannedList.map((p) => p.exerciseId)}
          onAdd={addExercise}
          onClose={() => setShowAddExercise(false)}
        />
      )}

      {showRirHelp && (
        <RirHelpSheet targetRir={currentPlanned.targetRir} onClose={() => setShowRirHelp(false)} />
      )}

      {guideId && (
        <ExerciseGuideSheet
          exerciseId={guideId}
          activeExerciseId={currentExercise.id}
          onClose={() => setGuideId(null)}
          onUse={handleSwapExercise}
        />
      )}
    </div>
  );
}
