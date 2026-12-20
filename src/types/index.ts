export type Goal = "fuerza" | "hipertrofia" | "powerlifting" | "recomposicion";
export type Equipment = "gimnasio" | "mancuernas" | "casa";
export type WeightUnit = "kg" | "lb";
export type MuscleGroup = "Pecho" | "Espalda" | "Piernas" | "Hombros" | "Brazos" | "Core";

export type LiftId = "banca" | "sentadilla" | "peso-muerto" | "press-militar" | "dominadas";

export type MesocyclePhase = "Acumulación" | "Intensificación" | "Descarga";

export interface UserProfile {
  name: string;
  hunterRank: string;
  level: number;
  xp: number;
  nextLevelXp: number;
  goal: Goal;
  daysPerWeek: number;
  sessionMinutes: number;
  equipment: Equipment;
  bodyweightKg: number;
  unit: WeightUnit;
  macroQuestSync: boolean;
  isPremium: boolean;
  onboardingCompleted: boolean;
  initial1RM: {
    banca: number | null;
    sentadilla: number | null;
    pesoMuerto: number | null;
  };
}

export type MovementPattern =
  | "sentadilla"
  | "bisagra"
  | "empuje-horizontal"
  | "empuje-vertical"
  | "tiron-horizontal"
  | "tiron-vertical"
  | "pierna-accesorio"
  | "hombro-accesorio"
  | "biceps"
  | "triceps";

/** Base para estimar el e1RM de un ejercicio: un 1RM inicial o el peso corporal. */
export type StrengthBase = "banca" | "sentadilla" | "pesoMuerto" | "pesoCorporal";

export interface Exercise {
  id: string;
  liftId?: LiftId;
  name: string;
  muscle: MuscleGroup;
  /** Equipamiento mínimo necesario. "gimnasio" ⊃ "mancuernas" ⊃ "casa". */
  equipment: Equipment;
  pattern: MovementPattern;
  compound: boolean;
  /** e1RM estimado = base × ratio. Con pesoCorporal la carga incluye el cuerpo. */
  strength: { base: StrengthBase; ratio: number };
  defaultRestSec: number;
  /**
   * Ejercicio con mancuernas: los kg son los de UNA mancuerna (la que coges del mueble, de 2 en 2 kg) y el e1RM
   * también. 2 si se usan dos a la vez (press, curl…), 1 si es una sola (goblet, remo a una mano…).
   */
  dumbbells?: 1 | 2;
}

/** Ficha de técnica de un ejercicio (biblioteca). */
export interface ExerciseGuide {
  exerciseId: string;
  summary: string;
  steps: string[];
  tips: string[];
  mistakes: string[];
  /** Rutas públicas de las fotos (posición inicial y final). Vacío si no hay. */
  images: string[];
}

export interface PlannedExercise {
  exerciseId: string;
  sets: number;
  repRange: string;
  targetRir: number;
  targetKg: number;
  /** Reps objetivo dentro del rango (doble progresión); si falta, el mínimo del rango. */
  targetReps?: number;
  lastSessionText: string;
  /** Aviso del plan para esta aparición (p. ej. por qué se cambió para romper un estancamiento). */
  note?: string;
}

export interface WorkoutPlan {
  id: string;
  title: string;
  questCode: string;
  estimatedMinutes: number;
  muscles: MuscleGroup[];
  exercises: PlannedExercise[];
}

export interface ActiveSetRow {
  id: string;
  setNumber: number;
  kg: number;
  reps: number;
  /** 0, 1, 2, 3, 4 (4 = 4+). null = aún sin marcar: hay que marcarlo para dar la serie por hecha. */
  rir: number | null;
  completed: boolean;
  isPr: boolean;
  e1rm: number;
}

export interface WeeklyE1rmPoint {
  week: string;
  weekIndex: number;
  e1rmKg: number;
  bestSet: string;
}

export interface WeeklyNutritionPoint {
  week: string;
  weekIndex: number;
  proteinG: number;
  kcal: number;
}

export interface PersonalRecord {
  id: string;
  exerciseName: string;
  liftId: LiftId;
  e1rmKg: number;
  setSummary: string;
  dateLabel: string;
  deltaKg: number;
}

export interface StagnationAlert {
  liftId: LiftId;
  liftName: string;
  weeksStalled: number;
  summary: string;
  cause: string;
}

export interface MesocycleDay {
  dayLabel: string;
  sessionTitle: string;
  focus: string;
  completed: boolean;
  isToday?: boolean;
}

export interface MesocycleWeek {
  weekNumber: number;
  phase: MesocyclePhase;
  intensityLabel: string;
  isCurrent: boolean;
  days: MesocycleDay[];
}

export interface CoachMessage {
  id: string;
  role: "coach" | "user";
  text: string;
  timestamp: string;
}

export interface ProgressionNote {
  exerciseName: string;
  exerciseId?: string;
  decision: "increase-load" | "decrease-load" | "add-rep" | "hold";
  nextKg: number;
  nextTargetReps: number;
  /** Si se detectó estancamiento: qué cambio se aplica y por qué. */
  plateauBreak?: { kind: PlateauBreakKind; message: string };
}

/** Cambio automático para romper un estancamiento de un ejercicio. */
export type PlateauBreakKind = "descarga" | "rango" | "variante";

export interface WorkoutSummary {
  workoutTitle: string;
  totalVolumeKg: number;
  completedSets: number;
  prsCount: number;
  prNames: string[];
  durationSeconds: number;
  xpEarned: number;
  leveledUp: boolean;
  newLevel: number;
  newRank: string;
  progressions: ProgressionNote[];
  mesocycleCompleted: boolean;
  /** Si te sobraba tiempo y se han rellenado las próximas sesiones (engine/sessionFit). */
  timeFit?: { addedSets: number; nextSessionMinutes: number; sessionMinutes: number };
}

export type TemplateId = "full-body" | "torso-pierna" | "ppl" | "powerlifting";

export interface PlannedSession {
  id: string;
  dayLabel: string;
  title: string;
  focus: string;
  muscles: MuscleGroup[];
  estimatedMinutes: number;
  exercises: PlannedExercise[];
}

export interface GeneratedWeek {
  weekNumber: number;
  phase: MesocyclePhase;
  intensityLabel: string;
  targetRir: number;
  sessions: PlannedSession[];
}

export interface Mesocycle {
  id: string;
  createdAt: string;
  goal: Goal;
  template: TemplateId;
  templateName: string;
  weeks: GeneratedWeek[];
  /** Formato de las cargas (ver `LOAD_FORMAT` en engine/loads.ts). Sin él: mancuernas como suma de las dos. */
  loadFormat?: number;
}

export interface LoggedSet {
  kg: number;
  reps: number;
  rir: number;
  e1rm: number;
  isPr: boolean;
}

export interface LoggedExercise {
  exerciseId: string;
  /** Ejercicio original del plan (difiere de exerciseId si se sustituyó). */
  plannedExerciseId: string;
  sets: LoggedSet[];
  /** Cambio aplicado tras esta sesión por estancamiento (marca el inicio de un nuevo bloque). */
  plateauBreak?: PlateauBreakKind;
  /** Añadido por el usuario fuera del plan: cuenta para marcas y volumen, no para progresión ni estancamientos. */
  extra?: boolean;
}

export interface WorkoutLog {
  id: string;
  sessionId: string;
  mesocycleId: string;
  title: string;
  completedAt: string;
  durationSeconds: number;
  exercises: LoggedExercise[];
  xpEarned: number;
  /** Sesión de la semana de descarga (no cuenta para detectar estancamientos). */
  deload?: boolean;
  /** Formato de las cargas (ver `LOAD_FORMAT` en engine/loads.ts). Sin él: mancuernas como suma de las dos. */
  loadFormat?: number;
}
