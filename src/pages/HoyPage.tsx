import { useState } from "react";
import { ChevronRight, Clock, Flame, Play, Swords, Undo2 } from "lucide-react";
import { useApp } from "@/components/AppContext";
import { WeeklyGoalCard } from "@/components/WeeklyGoalCard";
import {
  formatLoad,
  getExerciseById,
  getTodayWorkout,
  getUndoableWorkout,
  undoLastWorkout,
} from "@/services/strengthService";
import { getWorkoutDraft } from "@/services/workoutDraftService";

export function HoyPage() {
  const { profile, startWorkout, updateProfile } = useApp();
  const undoable = getUndoableWorkout();
  const [confirmUndo, setConfirmUndo] = useState(false);
  const reopen = () => {
    const restored = undoLastWorkout();
    if (!restored) return;
    updateProfile(restored);
    startWorkout();
  };
  const workout = getTodayWorkout();
  const draft = getWorkoutDraft(workout.id);
  // Con el entreno a medias, la lista es la suya (cambios y ejercicios añadidos incluidos).
  const plannedList = draft?.plannedList ?? workout.exercises;
  const doneByExercise = (idx: number) =>
    draft?.setsByExercise[idx]?.filter((row) => row.completed).length ?? 0;

  return (
    <div className="space-y-5 px-4 py-4">
      <WeeklyGoalCard />

      {undoable && (
        <section className="rounded-2xl border border-border bg-surface px-4 py-3">
          {confirmUndo ? (
            <>
              <p className="text-sm text-foreground">
                ¿Reabrir «{undoable.title}»? Se quita del historial y del plan hasta que lo vuelvas
                a terminar, con tus series tal cual.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmUndo(false)}
                  className="min-h-[48px] flex-1 rounded-xl border border-border bg-background font-display text-sm font-bold text-foreground"
                >
                  No
                </button>
                <button
                  type="button"
                  onClick={reopen}
                  className="min-h-[48px] flex-1 rounded-xl border border-primary/50 bg-primary/15 font-display text-sm font-bold text-primary"
                >
                  Sí, reabrir
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-3">
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                ¿Te dejaste algo en «{undoable.title}»?
              </p>
              <button
                type="button"
                onClick={() => setConfirmUndo(true)}
                className="flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-xl border border-border bg-background px-3 font-display text-sm font-bold text-foreground"
              >
                <Undo2 className="h-4 w-4" />
                Reabrir
              </button>
            </div>
          )}
        </section>
      )}

      <section className="system-panel relative overflow-hidden rounded-2xl p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/15 px-2.5 py-1 font-display text-xs font-bold tracking-wider text-primary">
            <Swords className="h-3.5 w-3.5" />
            {workout.questCode}
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <Clock className="h-3.5 w-3.5 text-primary" />~{workout.estimatedMinutes} min
          </span>
        </div>

        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
          {workout.title}
        </h1>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {workout.muscles.map((muscle) => (
            <span
              key={muscle}
              className="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-medium text-secondary-foreground"
            >
              {muscle}
            </span>
          ))}
        </div>

        <button
          type="button"
          onClick={() => startWorkout()}
          className="mt-4 flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 font-display text-lg font-bold tracking-wide text-primary-foreground system-glow transition-transform active:scale-[0.98]"
        >
          <Play className="h-5 w-5 fill-current" />
          {draft ? "Continuar entreno" : "Empezar entreno"}
        </button>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold uppercase tracking-wider text-foreground">
            Objetivos de la sesión
          </h2>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
            <Flame className="h-3.5 w-3.5" />
            {plannedList.length} ejercicios
          </span>
        </div>

        <div className="space-y-2.5">
          {plannedList.map((planned, index) => {
            const exercise = getExerciseById(planned.exerciseId);
            if (!exercise) return null;
            return (
              <button
                type="button"
                key={`${index}-${planned.exerciseId}`}
                onClick={() => startWorkout(index)}
                className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3.5 text-left active:scale-[0.99]"
              >
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-primary/30 bg-surface font-display text-sm font-bold text-primary">
                  0{index + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-base font-bold text-foreground">
                    {exercise.name}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-primary">
                    {planned.sets} ×{" "}
                    {planned.targetReps
                      ? `${planned.targetReps} (${planned.repRange})`
                      : planned.repRange}{" "}
                    @ RIR {planned.targetRir} ·{" "}
                    {formatLoad(planned.targetKg, profile.unit, exercise)}
                  </p>
                  <p
                    className={`mt-0.5 text-xs ${
                      planned.note && doneByExercise(index) === 0
                        ? "font-semibold text-gold"
                        : "text-muted-foreground"
                    }`}
                  >
                    {doneByExercise(index) > 0
                      ? `${doneByExercise(index)}/${draft?.setsByExercise[index]?.length ?? planned.sets} series hechas`
                      : (planned.note ?? planned.lastSessionText)}
                  </p>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
