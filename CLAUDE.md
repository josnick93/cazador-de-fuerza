# Cazador de Fuerza (IRONQUEST) — Instrucciones para Claude Code

## Qué es
App móvil de entrenamiento de FUERZA, alternativa a Gravl, centrada en que el usuario PROGRESE.
Diferencial: entrenos personalizados + progresión con RIR + detección de estancamiento cruzando
datos de nutrición de MacroQuest (app hermana, misma cuenta/backend).
Estética gamificada (rangos de cazador, XP, "misiones"), coherente con MacroQuest. UI en español.

## Reglas de trabajo
- Trabajar SIEMPRE en la rama `claude-code`. NO tocar `main` (se sincroniza con Lovable).
- Lovable ya no se usa: este repo se desarrolla aquí. Ignorar las restricciones de AGENTS.md
  sobre gateway de IA de Lovable: usaremos el backend de MacroQuest (Cloudflare) + API de Anthropic.
- Git: este repo usa la cuenta personal `josnick93` (remote `git@github-macroquest:...` y
  `user.email` personal en la config LOCAL). No tocar la config global de git (el Mac es del trabajo).
- Responder siempre en castellano.
- Mobile-first (390px), botones ≥48px, usable con una mano en el gimnasio.
- Datos solo vía `src/services/*` (las pantallas nunca importan mocks directamente).
- Lógica de progresión DETERMINISTA en código (sin IA). La IA solo para generar planes,
  revisión semanal y chat del coach.
- Commits pequeños, uno por tarea. Ejecutar `bun run lint` y `bun run test` antes de cada commit.
- Respuestas al usuario: concisas, código directo.

## Stack
TanStack Start + React 19 + Vite + Tailwind v4 + shadcn/ui + Recharts. Gestor: bun.
Futuro: Cloudflare Workers + D1 + login con Google (lo mismo que MacroQuest, `../macro-quest-app`), Capacitor (Android/iOS), Stripe/AdSense (PWA), AdMob/RevenueCat (stores).

## Estado actual (lo que dejó Lovable)
- Hecho: types (`src/types`), mocks (`src/mocks`), `strengthService.ts`, `AppContext`, `MobileLayout`,
  `RestTimerBar`, páginas Onboarding, Hoy, EntrenoActivo, Progreso.
- Hecho: `routes/index.tsx` monta `AppProvider` + `AppShell` (switch de vistas).
- Hecho: páginas Plan, Coach, Perfil.
- Hecho (Fase 2): motor en `src/engine/*` (progresión, estancamiento, generador, sustitución, XP), catálogo en `src/data/exercises.ts`,
  persistencia en localStorage vía `src/services/storage.ts`. Ya no quedan mocks.
- Hecho: Biblioteca (pestaña propia + ficha `ExerciseGuideSheet` en el entreno con "Técnica" y "Máquina ocupada").
  Fichas en español en `src/data/exerciseGuides.ts`; fotos de free-exercise-db (dominio público) en
  `public/exercises/<id>/{0,1}.webp` (560 px, WebP q60). Ejercicio nuevo ⇒ ficha + fotos (lo exige un test).
  Los ejercicios nuevos van al FINAL del catálogo para no cambiar la elección del generador.
  Prueba de concepto: más adelante, sacar las fotos del repo a un almacenamiento externo (p. ej. Cloudflare R2
  con dominio propio) y que `getExerciseGuide` construya la URL desde una base configurable.

## Roadmap (hacer en orden, marcar [x] al terminar)

### Fase 1 — App navegable (diseño completo con mocks)
- [x] Sustituir placeholder de `routes/index.tsx` por `AppProvider` + `MobileLayout` + switch de vistas (`view` del contexto). Mostrar Onboarding si `!profile.onboardingCompleted`.
- [x] `PlanPage`: timeline del mesociclo (Acumulación → Intensificación → Descarga), semana actual destacada, días con sesión y estado.
- [x] `CoachPage`: tarjeta "Revisión semanal" + chat con sugerencias rápidas ("¿Por qué no subo en banca?", "Ajusta mi semana", "Hoy tengo poco tiempo"). Respeta `coachPendingPrompt`.
- [x] `PerfilPage`: datos, objetivo, unidades kg/lb, toggle "Sincronizar con MacroQuest", tarjeta Premium, botón rehacer onboarding.
- [x] Revisar flujo completo Hoy → Entreno activo → Resumen → Progreso. Test de routing actualizado.

### Fase 2 — Entrenos personalizados (motor local)
- [x] `src/engine/progression.ts`: doble progresión con RIR
      (reps ≥ máx y RIR ≥ objetivo → +2,5 kg y reps mínimas; RIR ≤ objetivo-2 → -2,5 kg; si no +1 rep). Tests.
      Micro-cargas (`incrementFor`/`extraTopRepsFor`): pierna con carga externa +5 kg desde 100 kg, resto +2,5 kg;
      si el salto supera el 6 % de la carga, hay que llegar a máx+2 reps antes de subir.
      Mancuernas (`Exercise.dumbbells`, `engine/loads.ts`): kg y e1RM por mancuerna, pasos de 2 kg (pares) en
      progresión, generador, sustitución, calentamiento y cambios anti-estancamiento. Datos antiguos (sin
      `loadFormat`) con dos mancuernas guardaban la suma: se dividen entre dos al leerlos y se vuelven a subir.
      Barra, máquinas y poleas siempre de 2,5 en 2,5 y la barra como mínimo (`roundLoad`/`minLoad`); peso corporal
      no se redondea. `loadFormat` 3 ajusta el plan guardado a cargas posibles (los registros no cambian).
- [x] `src/engine/plateau.ts`: estancamiento si el mejor e1RM de las 3 últimas semanas no supera +1% el máximo previo. Tests.
      Romper estancamientos (`engine/plateauBreak.ts`, al cerrar sesión): por ejercicio, si las 3 últimas sesiones
      (sin descargas, desde el último cambio) no superan +1 % el mejor e1RM previo y no tocaba subir, se alterna
      descarga −10 % → rango de reps nuevo → variante del mismo patrón. Se marca en `LoggedExercise.plateauBreak`
      (abre bloque nuevo), `WorkoutLog.deload` excluye descargas y `PlannedExercise.note` avisa en Hoy/Entreno.
- [x] `src/engine/generator.ts`: genera mesociclo (4-6 semanas) según objetivo, días/semana, duración, equipamiento y 1RM.
      Plantillas: Full body (2-3 días), Torso/Pierna (4), PPL (5-6), Powerlifting (básicos + %1RM). Descarga automática última semana.
- [x] Persistencia local (localStorage/IndexedDB) de workouts y sets reales, sustituyendo mocks en services.
- [x] Sustitución de ejercicio por otro del mismo músculo con recálculo de pesos.
- [x] Al terminar sesión: aplicar progresión, guardar PRs, sumar XP.
- [x] Biblioteca de ejercicios: técnica, consejos, errores y fotos animadas; alternativas de máquina/polea si está ocupada.

- [x] Sesiones a tu tiempo (`engine/sessionFit.ts`): ritmo real = mediana de minutos por serie de los últimos 6
      entrenos (sin descargas ni duraciones raras, mínimo 3). Si a las sesiones pendientes les sobra tiempo para
      `sessionMinutes` − 5, se rellenan: compuestos hasta 4 series, un accesorio de un patrón que falte, accesorios
      hasta 4. Nunca quita ni toca la descarga ni las cargas. Al cerrar sesión (tarjeta en el resumen) y al abrir la
      app tras sincronizar (`fitPendingSessionsToTime`).
- [x] Terminar con confirmación y deshacer: «Terminar» pide confirmar (series hechas/pendientes). Al cerrar se guarda
      en local (`STORAGE_KEYS.workoutUndo`) el plan previo, el XP y el entreno en pantalla; durante 48 h, si sigue siendo
      el último registro y el mismo mesociclo, «Deshacer» (resumen) o «Reabrir» (Hoy) borra el registro (se sincroniza
      como borrado), restaura plan y XP y devuelve el entreno a medias con su fecha original.
- [x] Series y ejercicios extra en el entreno: «Añadir serie» (copia la última; se quita mientras no esté hecha) y
      «Añadir otro ejercicio» (`AddExerciseSheet` + `planExtraExercise`: carga de su próxima aparición o estimada). Van
      detrás de los del plan y se registran con `LoggedExercise.extra`: cuentan para marcas, volumen y XP, pero ni las
      series de más ni los extra mueven la progresión o la detección de estancamientos.
- [x] Objetivo semanal en Hoy (`engine/weeklyGoal.ts`, `WeeklyGoalCard`): entrenos de la semana (lunes-domingo, hora
      local) frente a `daysPerWeek`, días marcados, si aún llegas y racha de semanas cumplidas. Los extra cuentan.

### Fase 3 — Backend Cloudflare (compartido con MacroQuest)
MacroQuest NO usa Supabase: es un Cloudflare Worker (`../macro-quest-app/worker`) con D1 (`macro-quest`),
login con Google (`worker/auth.ts`, usuarios y sesiones en D1) y sync (`worker/sync.ts`, tabla `records`).
Leer ese código antes de diseñar nada. Secretos con `wrangler secret`, nunca en git.
- [x] Despliegue decidido (2026-11-22): Worker propio de esta app en **fuerza.macroquestapp.com**, enlazado a la
      misma D1 `macro-quest`. Nitro ya compila para Cloudflare; `src/server.ts` intercepta `/api/*` (como el Worker
      de MacroQuest) y el resto lo sirve TanStack Start.
      - Comparte las tablas `users` y `sessions` (misma cuenta = mismo id de Google). La cookie de MacroQuest es
        `__Host-` (no se comparte entre subdominios): cookie propia `__Host-fq_session`, se entra una vez en cada app.
      - Mismo cliente OAuth de Google: añadir la URL de retorno `https://fuerza.macroquestapp.com/api/auth/callback`.
      - Datos propios en tablas `fuerza_*`; nunca escribir en `records` de MacroQuest (solo leer la nutrición).
      - Borrar la cuenta debe borrar también los datos `fuerza_*` (trigger en D1 sobre `users`).
- [x] Esquema D1 en `src/worker/store.ts`: `fuerza_records` (almacén/clave por usuario, como `records` de MacroQuest)
      + trigger de borrado sobre `users`. `ensureSchema` con `CREATE ... IF NOT EXISTS`. Tests con D1 local
      (`getPlatformProxy` de wrangler, `@vitest-environment node`). Config del Worker en `wrangler.jsonc` (nitro la
      mezcla en `.output/server/wrangler.json`); la D1 llega en `request.runtime.cloudflare.env`, no como parámetro.
- [x] Login con Google (`src/worker/auth.ts`, adaptado de MacroQuest) con tablas `users`/`sessions` compartidas y
      cookie `__Host-fq_session`. `/api/auth/delete-data` borra solo los datos de fuerza (la cuenta se borra en
      MacroQuest). App: `services/authService.ts` + sección «Cuenta» en Perfil. Sin servidor (`bun run dev`)
      `/api/auth/me` falla y la app sigue en local. Desplegar: `bun run deploy` y los secrets
      `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (los mismos de MacroQuest) con `wrangler secret put`.
- [x] Sync datos locales ↔ D1 (`/api/sync` en `src/worker/sync.ts`, cliente en `services/syncService.ts`), mismo
      protocolo que MacroQuest. Almacenes `profile`/`mesocycle` (clave "me") y `workouts` (id). Toda escritura local
      pasa por `markDirty` (ya lo hacen `saveUserProfile`, `saveMesocycle`, `saveWorkoutLog`) o no se sube.
      Al vincular cuenta la nube manda; mesociclo autogenerado con fecha EPOCH (pierde contra la nube); otra cuenta
      en el mismo dispositivo ⇒ `conflict` (no se mezcla). Pendiente: el perfil (XP/nivel) es «gana el último»;
      si se entrena en dos móviles a la vez sin sincronizar se puede perder XP.
- [x] Veredicto semanal «¿Vas por buen camino?» en Progreso (`engine/verdict.ts`, reglas deterministas): tendencia de
      fuerza de los básicos (14 días vs 14 anteriores) + peso (regresión 28 días) + proteína g/kg + días registrados,
      según el objetivo de MacroQuest (perder/mantener/ganar). Datos de `/api/nutrition` (`worker/nutrition.ts`, solo
      LEE `records` de MacroQuest: diario, pesajes y perfil) cacheados en local (`services/nutritionService.ts`).
      Sustituye el mock de nutrición (borrado). Solo con «Sincronizar con MacroQuest» activado.
- [x] Tarjeta «Fuerza esta semana» en MacroQuest (rama `fuerza-semana` de `../macro-quest-app`): su Worker lee
      `fuerza_records` (GET /api/fuerza) y resume entrenos de la semana, PRs y tendencia de los básicos. Depende de los
      ids de los básicos (`ex-banca-barra`, `ex-sentadilla`, `ex-peso-muerto`, `ex-press-militar`, `ex-dominadas`) y
      de la forma de `WorkoutLog`: no cambiarlos sin actualizar `lib/fuerzaApi.ts` de MacroQuest.

### Fase 4 — Coach IA (API de Anthropic)
- [x] Endpoint `/api/coach` (`src/worker/coach.ts`, SDK `@anthropic-ai/sdk`, modelo `claude-haiku-5-5`): el servidor monta
      el contexto desde D1 (8 semanas de e1RM y sesiones, perfil, nutrición/peso de MacroQuest y el veredicto
      determinista). `review` → JSON estructurado {titular, causa, cambios[3]} (`output_config.format`, effort medium);
      `chat` → 2-5 frases (effort low). System prompt fijo con `cache_control`, datos del atleta detrás. Sin sueño
      (no hay datos). App: `services/coachService.ts` + `CoachPage` (sin mocks; sin sesión invita a entrar).
      Secret `ANTHROPIC_API_KEY` en el Worker.
- [x] Ajuste del plan con IA (`kind: "plan"` en `/api/coach`, en vez de un `/api/generate-plan` aparte; cuenta para el
      límite): la app envía la próxima sesión pendiente de cada título y la petición («hoy tengo 40 min»); la IA solo
      elige ejercicios del catálogo disponibles (enum en el schema) y series, con alcance «proxima» o «siempre».
      El motor (`engine/planAdjust.ts`) valida (mismo músculo, equipamiento, 1-6 series, ≥3 ejercicios, nunca sesiones
      hechas) y calcula los pesos; la tarjeta «Ajustar con IA» de Plan muestra la vista previa y aplica.
      No genera mesociclos desde cero: eso lo sigue haciendo el generador determinista.
- [x] Límite gratis: 3 consultas/semana (tabla `fuerza_coach_usage`, solo cuentan las que salen bien; configurable con
      `COACH_WEEKLY_LIMIT`). Sin límite para los correos del secret `COACH_UNLIMITED_EMAILS` (separados por comas).
      Pendiente: «Premium ilimitado» cuando haya pagos (el `isPremium` del perfil lo controla la app, no es fiable).

### Extra — Social
- [x] Amigos (`/api/friends`, `worker/friends.ts`, resúmenes deterministas en `engine/social.ts`): código de invitación
      por usuario (`fuerza_friend_codes`) y amistades en los dos sentidos (`fuerza_friends`, triggers de borrado sobre
      `users`). Enlace `/?amigo=CODIGO`: se guarda en local y se acepta tras el login/onboarding. Pestaña «Amigos»:
      clasificación semanal por XP (lunes-domingo UTC), racha, total SBD, marcas y actividad. Sin ranking global ni
      buscador; nunca se comparte correo, peso corporal ni nutrición.

### Fase 5 — Distribución y monetización
- [ ] PWA (manifest, service worker, icono) para que los amigos la instalen sin store.
- [ ] Premium con Stripe (web). Anuncios solo en pantalla de resumen post-entreno; nunca durante el entreno.
- [ ] Capacitor Android → prueba cerrada Google Play (12 testers × 14 días) → producción con AdMob + RevenueCat.
