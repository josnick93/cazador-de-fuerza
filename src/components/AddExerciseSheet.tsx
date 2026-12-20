import { useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { ExerciseThumb } from "@/components/ExerciseThumb";
import { searchAvailableExercises } from "@/services/strengthService";
import type { MuscleGroup } from "@/types";

const MUSCLES: (MuscleGroup | "todos")[] = [
  "todos",
  "Pecho",
  "Espalda",
  "Piernas",
  "Hombros",
  "Brazos",
];

interface Props {
  /** Ejercicios ya en la sesión: elegirlos suma una serie en vez de repetirlos. */
  inSession: string[];
  onAdd: (exerciseId: string) => void;
  onClose: () => void;
}

/** Elegir un ejercicio fuera del plan para hacerlo hoy. */
export function AddExerciseSheet({ inSession, onAdd, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState<MuscleGroup | "todos">("todos");
  const results = searchAvailableExercises({ query, muscle });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-background/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-exercise-title"
        onClick={(e) => e.stopPropagation()}
        className="system-panel flex h-[85dvh] w-full max-w-[390px] flex-col rounded-t-2xl"
      >
        <div className="space-y-3 border-b border-border px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2
                id="add-exercise-title"
                className="font-display text-lg font-bold text-foreground"
              >
                Añadir ejercicio
              </h2>
              <p className="text-xs text-muted-foreground">Solo para hoy: no cambia tu plan</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface text-foreground"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <label className="relative block">
            <span className="sr-only">Buscar ejercicio</span>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar: tríceps, peso muerto…"
              className="min-h-[48px] w-full rounded-xl border border-input bg-surface pl-10 pr-3 text-base text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </label>
          <div
            role="group"
            aria-label="Filtrar por músculo"
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
          >
            {MUSCLES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={muscle === m}
                onClick={() => setMuscle(m)}
                className={`min-h-[48px] shrink-0 rounded-xl border px-3.5 text-sm font-semibold ${
                  muscle === m
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-card text-muted-foreground"
                }`}
              >
                {m === "todos" ? "Todos" : m}
              </button>
            ))}
          </div>
        </div>

        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-6 pt-3">
          {results.length === 0 && (
            <li className="py-6 text-center text-sm text-muted-foreground">
              No hay ejercicios con esa búsqueda.
            </li>
          )}
          {results.map((ex) => (
            <li key={ex.id}>
              <button
                type="button"
                onClick={() => onAdd(ex.id)}
                className="flex min-h-[56px] w-full items-center gap-2.5 rounded-xl border border-border bg-surface p-2 text-left active:scale-[0.99]"
              >
                <ExerciseThumb exerciseId={ex.id} className="h-10 w-12" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{ex.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {inSession.includes(ex.id) ? "Ya en la sesión · suma una serie" : ex.muscle}
                  </span>
                </span>
                <Plus className="h-5 w-5 shrink-0 text-primary" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
