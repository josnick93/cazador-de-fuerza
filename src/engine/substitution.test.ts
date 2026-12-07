import { describe, expect, it } from "vitest";
import { EXERCISE_CATALOG } from "@/data/exercises";
import type { GeneratorInput } from "./generator";
import { findAlternatives, substitutePlannedExercise } from "./substitution";

const ex = (id: string) => EXERCISE_CATALOG.find((e) => e.id === id)!;
const input: GeneratorInput = {
  goal: "fuerza",
  daysPerWeek: 4,
  sessionMinutes: 60,
  equipment: "gimnasio",
  bodyweightKg: 78,
  initial1RM: { banca: 100, sentadilla: 135, pesoMuerto: 165 },
};
const planned = {
  exerciseId: "ex-banca-barra",
  sets: 3,
  repRange: "5-7",
  targetRir: 2,
  targetKg: 80,
  lastSessionText: "",
};

describe("findAlternatives", () => {
  it("devuelve ejercicios del mismo músculo compatibles con el equipamiento", () => {
    const gym = findAlternatives(ex("ex-banca-barra"), EXERCISE_CATALOG, "gimnasio").map(
      (e) => e.id,
    );
    expect(gym).toEqual([
      "ex-press-inclinado",
      "ex-banca-mancuernas",
      "ex-flexiones-lastradas",
      "ex-press-maquina",
      "ex-press-smith",
      "ex-contractora",
      "ex-cruce-poleas",
    ]);
    const home = findAlternatives(ex("ex-banca-mancuernas"), EXERCISE_CATALOG, "casa").map(
      (e) => e.id,
    );
    expect(home).toEqual(["ex-flexiones-lastradas"]);
  });

  it("pone primero las del mismo patrón de movimiento", () => {
    const alts = findAlternatives(ex("ex-sentadilla"), EXERCISE_CATALOG, "gimnasio");
    const firstOther = alts.findIndex((e) => e.pattern !== "sentadilla");
    expect(firstOther).toBeGreaterThan(0);
    expect(alts.slice(0, firstOther).every((e) => e.pattern === "sentadilla")).toBe(true);
    expect(alts.slice(firstOther).some((e) => e.pattern === "sentadilla")).toBe(false);
    expect(alts.map((e) => e.id)).toContain("ex-sentadilla-hack");
  });
});

describe("substitutePlannedExercise", () => {
  it("escala la carga por la relación de e1RM y conserva series, reps y RIR", () => {
    const r = substitutePlannedExercise(
      planned,
      ex("ex-banca-barra"),
      ex("ex-press-inclinado"),
      input,
    );
    // 80 × 85 / 100 = 68 → 67,5
    expect(r).toMatchObject({
      exerciseId: "ex-press-inclinado",
      targetKg: 67.5,
      sets: 3,
      repRange: "5-7",
      targetRir: 2,
    });
    expect(r.lastSessionText).toBe("Sustituye a Press Banca con Barra");
  });

  it("usa el historial real si existe", () => {
    const r = substitutePlannedExercise(
      planned,
      ex("ex-banca-barra"),
      ex("ex-banca-mancuernas"),
      input,
      { "ex-banca-mancuernas": 60 },
    );
    // Por mancuerna: 80 × 60 / 100 = 48 (ya es par).
    expect(r.targetKg).toBe(48);
  });

  it("con mancuernas: peso de cada una, de 2 en 2 y nunca 0", () => {
    const lateral = { ...planned, exerciseId: "ex-elevaciones-laterales", targetKg: 10 };
    const r = substitutePlannedExercise(
      lateral,
      ex("ex-elevaciones-laterales"),
      ex("ex-elevaciones-mancuernas"),
      input,
    );
    // Polea 10 kg (e1RM 15) → mancuerna e1RM 8: 10 × 8 / 15 = 5,3 → 4 kg cada una.
    expect(r.targetKg).toBe(4);
    const tiny = substitutePlannedExercise(
      { ...lateral, targetKg: 1 },
      ex("ex-elevaciones-laterales"),
      ex("ex-elevaciones-mancuernas"),
      input,
    );
    expect(tiny.targetKg).toBe(2);
  });
});
