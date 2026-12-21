# Plan de mejoras — transcripción (después de la 1.ª prueba real)

Fecha: 2026-12-02 · Fuente: llamada de práctica en Google Meet (~38 min de audio,
327 frases, modelo **small** en GPU, pausa configurada por el usuario en 0,80 s).

> Regla de trabajo: el usuario usa la app en vivo desde `npm run dev` (puerto 5173).
> Cualquier cambio en `src/` recarga la página y se pierde la sesión. No editar `src/`
> mientras la esté usando; trabajar en copia aparte o pedir permiso antes.

## 1. Lo que midió la prueba

| Métrica | Resultado | Comentario |
|---|---|---|
| Tiempo del modelo por frase | p50 **1,1 s** · p90 **1,8 s** · máx 2,9 s | Crece con el largo del texto (el decodificador es el cuello de botella) |
| Tiempo total desde el fin de la frase | ≈ pausa (0,8 s) + modelo → **~2–2,6 s** | Meta: < 1,5 s |
| Frases cortadas a la fuerza (12 s sin pausa) | **46 de 327 (14 %)** | Parten oraciones: "…since he" / "is only one year old…" |
| Etiquetadas "idioma dudoso" | **29 de 214 (13 %)** | Casi todas frases mixtas (spanglish) o muy cortas |
| Alucinaciones descartadas | 0 | Filtro no se activó; hubo 2–3 frases inventadas que no atrapó |
| Frases perdidas / errores | 0 | Cola estable, sin caídas |

## 2. Errores observados (ejemplos reales)

- **Términos médicos:** "electroensef", "Electro NC Photogram" (electroencefalograma),
  "problemas neuronales, no dignos y cabros" (= *no diagnosticados*), "historiario médico".
- **Probables alucinaciones en audio corto/confuso:** "I was under arrest.", "Close endless.", "Buena Vee!".
- **Idioma mal etiquetado:** "No, porque…" → marcado EN; frases mixtas ("No. No. That's right. So, ¿Qué dijo…").
- **Cortes a mitad de oración** por el límite de 12 s.

## 3. Correcciones

### 2.ª prueba real (mamografía, ~14 min, 140 frases) — con el corte inteligente ya activo
- Cortes forzados: **14 % → 3 %**. Idioma dudoso: 13 % → 9 %. Modelo p50 1,2 s, p90 1,6 s.
- Nuevo: **bucle de repetición** ("Yes, please." ×7, 6,8 s de modelo).
- Nuevo: **números dictados partidos** en varias tarjetas ("2-0-0" / "8456" / "5017"; teléfono, ID).
- **Nombres propios** mal: un nombre hispano transcrito como nombre inglés parecido, apellidos con una letra cambiada.
- **Idioma equivocado con confianza alta:** "C, please. Dig me." (= "Sí, por favor. Dígame").

### Hecho (2026-12-02, después de la 2.ª prueba) — 20 pruebas unitarias en verde
1. **Corte inteligente de frases largas** (`segmenter.ts`): la pausa requerida baja de 0,65 s a 0,24 s
   entre el 40 % y el 85 % del largo máximo; si igual hay que cortar, se corta en el punto más
   silencioso de los últimos 3 s (prefiriendo el más tardío).
2. **Contexto para continuaciones** (`whisper.ts` + `worker.ts` + `main.ts`): si la frase anterior se
   cortó a la fuerza, la siguiente recibe su texto como contexto y conserva el idioma.
   Verificado en silencio: sin contexto "Rams, once a day…", con contexto "Once a day…".
3. **Idioma por el texto** (`lang.ts`): si Whisper dudó (< 80 %) y las palabras son claramente del otro
   idioma, se corrige la etiqueta (indicador "↺ idioma").
4. **Freno a bucles de repetición** (`text.ts` + `whisper.ts`): máximo de tokens según la duración del
   audio, y una frase repetida 3+ veces seguidas se deja en 2 (indicador "🔁 repetición recortada").
5. **Números dictados unidos** (`main.ts`): fragmentos solo numéricos seguidos (< 2,5 s entre sí) se
   juntan en una tarjeta y una entrada de "Datos clave".
6. **Copia estable:** `npm run estable` → http://localhost:4173 (versión congelada para llamadas).
   Ojo: es otro origen, así que el modelo se descarga una vez más ahí.

### Pendiente
7. ~~Modelo más preciso (turbo)~~ — **medido 2026-12-02, descartado.** Diálogo de prueba (12 frases,
   modo silencioso, RTX 3050, WebGPU):

   | Modelo | Carga | Tiempo por frase (p50 / p90) | Errores |
   |---|---|---|---|
   | **small** (enc fp32, dec q4) | 11 s | **0,87 s / 1,31 s** | Ninguno |
   | turbo (enc fp16, dec q4) | 43 s (+ ~1 GB de descarga) | 1,77 s / 2,01 s | **Omitió "twenty milligrams"** |
   | turbo (enc fp16, dec fp16) | 35 s | 1,82 s / 2,11 s | **Omitió "twenty milligrams"** |

   Turbo tiene un piso de ~1,6 s incluso para "Okay." (su codificador es pesado para esta GPU) y se salta
   palabras: inaceptable para dosis. **Se queda small.** Los errores de términos médicos y nombres se
   atacarán por otro lado (contexto, confianza por token, glosario), no con un modelo más grande.
8. **Decodificador fp16 para small** (`?dec=fp16`, ~descarga extra): probar si mejora términos médicos
   en audio real de llamada sin perder velocidad (en turbo no cambió nada).
9. **Nombres propios de la sesión:** pasar a Whisper una lista corta de nombres ya vistos (apellidos
   ya transcritos) como contexto neutral. Riesgo: sesgar idioma o inventar nombres → probar con cuidado.
10. **Filtro de alucinaciones por confianza:** usar la probabilidad media de los tokens para marcar
    frases dudosas ("I was under arrest", "C, please. Dig me") en vez de mostrarlas como seguras.
11. **Texto parcial en vivo** mientras la persona habla (solo si la GPU tiene margen).

## 4. Cómo se validará (sin reproducir audio)

- Pruebas unitarias del segmentador y del detector de idioma por texto.
- Prueba silenciosa por consola: `node scripts/transcribe-file.ts test-audio/dialogo-simulado-1.wav small`.
- Prueba real: el usuario repite una llamada de práctica y se comparan las mismas métricas de la tabla 1.

## 5. Notas del usuario (uso en llamadas)

| # | Nota | Estado |
|---|---|---|
| 1 | Botón de copiar por frase o por sección, para pasar líneas a DeepL rápido | ✅ 2026-12-03: 📋 por frase, 📋 turno (frases seguidas de la misma persona), clic en "Datos clave"/"Preguntas" copia el dato |
| 2 | Integrar DeepL | 🟡 2026-12-09: código listo (botón 🌐 por frase/turno + intermediario `worker/`), probado con DeepL simulado. **Falta** que el usuario cree las cuentas, despliegue el intermediario y verifique con una frase real (`docs/DEEPL.md`). Dato no confirmado en la documentación: si el español admite `formality` (se usa `prefer_more`, que no falla si no); y el destino inglés va como `EN-US`. |
| 3 | Pantalla demasiado alta; no se ven rápido las traducciones | ✅ 2026-12-09: encabezado de ~270 px a ~110 px (botones con etiquetas cortas; el selector de modelo se oculta al cargar, ⚙ Modelo lo recupera); panel de DeepL flotante que se cierra solo; Datos clave/Preguntas en una franja baja en ventanas angostas; traducciones en negrita. Corregido un error: el panel de DeepL no respetaba `hidden` y quedaba siempre abierto |
| 4 | Juntar los segmentos seguidos del proveedor en una sola frase coherente | ⏳ Pendiente. Diseño en la sección 7 |
| 5 | Tartamudeos y arranques falsos: a veces registra 1–2 palabras y luego repite la frase completa; unificar | ⏳ Pendiente. Diseño en la sección 7 |
| 6 | Evaluar traductores: Google AI y tu cuenta de Claude Pro, además de DeepL (prioridad: natural, siglas y términos médicos, rápido) | ⏳ Pendiente. Hallazgos en la sección 7. Se junta con el plan del traductor médico pendiente de aprobación |
| 7 | Analizador de contexto que autocorrija errores menores de transcripción (ej.: «calva» dicho por «calma») | ⏳ Pendiente. Diseño en la sección 7 |
| 8 | 2026-12-11: la transcripción estuvo mucho menos precisa; compartió el enlace con otra persona | 🔎 En análisis: ver sección 7 |
| — | Nota 5 de la lista del 12-10 llegó vacía | ❓ Pendiente de que el usuario la complete |

## 6. 3.ª prueba real — sesión de práctica larga en la web publicada (2026-12-03, ~1040 frases, ~2 h)

| Problema observado | Ejemplos | Corrección (2026-12-03) |
|---|---|---|
| "you" suelto inventado sobre silencio/ruido | 7 veces; también "Music" | Filtro de alucinaciones: se descartan |
| Frases que son solo muletillas | 18: "Um", "Ehh…", "Hmm.", "And…" | Se muestran atenuadas, sin entrar en datos clave/preguntas ni en "📋 turno" |
| Español corto transcrito como inglés sin sentido | "Nodog, not a roe" (= No doctor, para nada), "Press me", "See you doctor" | Confianza por palabra (log-prob medio) + si una frase < 4 s es dudosa, se decodifica también en el otro idioma y se queda la versión con confianza claramente mayor (+0,2) |
| Palabras dudosas presentadas como seguras | términos médicos mal oídos | "⚠ texto dudoso" + subrayado punteado cuando el log-prob medio < −1 |

Verificación silenciosa (`scripts/check-lang-confidence.ts`, modelo small): en 6/6 frases cortas el idioma correcto
tiene más confianza (−0,10 a −0,41) que el incorrecto (−0,33 a −1,75). Ojo: en el idioma incorrecto Whisper a veces
**traduce** ("Thank you" → "¡Gracias!"), por eso se exige margen antes de cambiar.

Pendiente de esta sesión:
- **Términos médicos mal oídos:** "chess pain" (chest), "very close veins" (varicose), "en el gésicos" (analgésicos),
  "This cuff/curve began suddenly" (cough), "shake your vitals" (check). → Probar un glosario médico como contexto,
  por idioma, solo después de detectar el idioma.
- **Varias voces en una tarjeta** (instructor + alumno sin pausa): requiere separar hablantes; fuera de alcance por ahora.

## 7. Análisis de las notas del 2026-12-10 / 11

### 8. ¿Por qué estuvo menos precisa la transcripción (12-11)?
- **Que otra persona use la página no puede afectar tu transcripción.** El modelo corre dentro del navegador de
  cada quien; no hay servidor compartido, solo archivos estáticos en GitHub Pages.
- **El motor de transcripción no cambió desde el 12-03 17:17** (commit 37b3e20). Los despliegues del 12-09 solo tocaron
  la interfaz y la traducción. Si las sesiones buenas fueron con la misma versión publicada, el cambio no viene del código.
  Si fueron con la copia local `localhost:4173` (más antigua), sí hay diferencia de versión: hay que confirmarlo.
- **Candidatas, de más a menos probable:** (1) el audio de ese día (volumen bajo, ruido, varias voces superpuestas,
  otra plataforma de llamada); (2) otro modelo cargado (ahora el selector se oculta tras cargar) o ejecución sin GPU;
  (3) el re-chequeo de idioma de frases cortas (37b3e20) puede equivocarse con audio malo y cambiar un texto correcto;
  (4) más hablantes/acentos distintos que en las prácticas anteriores.
- **Datos que faltan:** el texto de esa sesión (📋 Copiar todo), el texto del indicador de estado (modelo y GPU), qué dirección
  usó (nicora2244.github.io o localhost:4173) y desde qué aplicación se capturó el audio.
- **Propuesta para no adivinar la próxima vez:** mostrar la versión de la página en el pie y un botón "📊 Diagnóstico" que copie
  solo cifras (modelo, GPU, nº de frases, % con texto dudoso, nº de cambios de idioma, volumen medio), sin ningún texto.

### 4–5. Juntar frases y unificar tartamudeos
- **Juntar:** los segmentos consecutivos del mismo idioma con una pausa corta (< ~2,5 s) pasan a una tarjeta de turno que
  crece; se puede desplegar para ver los segmentos originales. Los botones 📋/🌐 actúan sobre el turno completo.
- **Arranques falsos:** si un segmento nuevo empieza con el texto del anterior (comparación aproximada de palabras), el nuevo
  reemplaza al anterior ("I think… / I think that you should"). Tartamudeos dentro de un segmento ("the the", "no no no"):
  se colapsan solo palabras funcionales repetidas; se conserva la repetición enfática. Una repetición idéntica y completa
  de una frase (cuando el proveedor repite por petición del intérprete) **no** se une: se marca como repetición.
- Lógica pura y con pruebas, sin cambiar el motor.

### 6. Traductores: lo que verifiqué
- **Tu cuenta de Claude Pro no sirve para la app:** [Pro no incluye acceso a la API](https://support.claude.com/en/articles/9876003-i-have-a-claude-pro-or-max-plan-why-do-i-need-to-pay-separately-for-api-usage);
  la API se paga aparte en la Consola (por uso).
- **Google tiene dos caminos distintos:**
  - [Cloud Translation](https://cloud.google.com/translate/pricing): 500 000 caracteres gratis al mes en los modelos NMT (no en los LLM);
    el modelo LLM cuesta ~10 USD por millón de caracteres de entrada y otro tanto de salida. No verifiqué su política de uso de datos.
  - [API de Gemini](https://ai.google.dev/gemini-api/docs/pricing): en el nivel gratuito los datos se usan para mejorar productos de Google
    y pueden ser revisados por personas. En el nivel de pago, no. **El nivel gratuito no sirve para texto de llamadas.**
- Propuesta: un script de comparación (`scripts/compare-translators.ts`) con ~30 frases sintéticas (siglas BP, EEG, MRI, ER, PRN, BID…, dosis,
  falsos amigos, regionalismos) y las claves de cada motor que tú pongas como variables de entorno. Mide exactitud de siglas, números,
  naturalidad (revisión tuya) y velocidad.

### 7. Analizador de contexto (calva → calma)
Tres niveles, de menor a mayor costo y riesgo:
1. **Glosario de confusiones fonéticas, local y gratis:** lista de pares frecuentes (chess/chest, cuff/cough, calva/calma…) y términos médicos;
   si una palabra parece confundida con una del glosario, se **marca** con la sugerencia y un clic la aplica.
2. **Contexto para Whisper:** pasar las últimas frases y los términos del glosario como contexto de cada segmento (ya se hace en continuaciones).
   Requiere detectar el idioma antes, para que el contexto no lo sesgue.
3. **Corrección con un modelo de lenguaje** (p. ej. Claude Haiku) viendo los últimos turnos: propone correcciones como diferencias visibles.
   Sujeto a la misma aprobación de privacidad que la traducción con Claude.
- **Regla de diseño:** nunca corregir en silencio. En contenido médico, un cambio automático de una palabra puede cambiar el sentido.

### Orden propuesto
A) diagnosticar la precisión (necesita tus datos) · B) tarjetas de turno y arranques falsos (4–5) · C) glosario de confusiones y contexto (7.1–7.2) ·
D) comparación de traductores (6), tras decidir privacidad y claves · E) corrección con modelo (7.3).

## 8. Noche del 2026-12-20 — plan para la capacidad de la sesión

Decisiones del usuario: pausa fija en 0,85 s; solo el modelo Small; interfaz más simple y profesional; compactar turnos.

- [x] **DeepL de punta a punta:** intermediario desplegado en Cloudflare (`interpretthisforme.workers.dev`), claves guardadas, la app conectó ("✓ Conectado").
- [x] **Bloque 1 — interfaz simple:** pausa fija en 0,85 s (sin deslizador); solo Small, que se prepara solo al abrir (con "Reintentar" si falla);
  barra de herramientas con un botón principal "Capturar llamada" que se cambia por el medidor y "Detener" mientras captura; iconos en vez de emojis;
  etiquetas "Proveedor · EN" / "Paciente · ES"; menos botones (se quitó el selector de modelo, el deslizador de pausa y la casilla de silencio:
  los archivos siempre se transcriben sin sonido).
- [x] **Bloque 2 — turnos compactos** (`src/core/turns.ts`, 15 pruebas): una tarjeta por turno de cada hablante (pausa < 2,5 s y mismo idioma);
  un arranque falso ("I think" → "I think that you should") se reemplaza por la frase completa, con regla estricta (todo el fragmento debe
  coincidir palabra por palabra, para no pisar dos preguntas distintas con el mismo comienzo); tartamudeos ("the the", "I think I think")
  colapsados sin tocar el énfasis ("no, no") ni los dígitos; muletillas dentro de un turno se descartan y las sueltas quedan atenuadas;
  los dígitos dictados heredan al hablante y se unen; repetición casi idéntica de lo ya dicho se marca "repetición" (sin unirla).
  Cada tarjeta tiene **Copiar** y **Traducir** del turno completo; si el turno crece tras traducirlo, la traducción se marca desactualizada.
  Probado con una conversación simulada (modo `?demo` solo en desarrollo): 13 segmentos → 8 tarjetas.
  Corregido de paso: "una" ya no se marca como dato (los números en palabras solo cuentan si les sigue una unidad o un tiempo) y se
  completaron los números en palabras (trece, catorce, sesenta…).
  Pendiente de ese diseño: copiar una sola frase dentro de un turno largo (por ahora se selecciona con el ratón).
- [ ] **Bloque 3 — DeepL traduciendo el turno completo** (probar con una frase real).
- [x] **Contador de uso de DeepL** (pedido por el usuario): junto al botón DeepL, con colores a 80 % / 95 % / 100 %; ventana con barra,
  "Este mes" y "Esta sesión". Se actualiza tras cada traducción, al volver a la pestaña, cada 5 min y al abrir la ventana.
- [ ] **Bloque 4 — diagnóstico:** versión visible y botón con cifras sin texto.
- [ ] **Bloque 5 — glosario de confusiones** (calva/calma, chess/chest…).
- [ ] **Bloque 6 — cierre:** pruebas, publicación estable y lista "antes de la primera llamada". Versión congelada a las 11 pm.
- [ ] Cambio de nombre a InterpretThisForMe (decidir qué hacer con el repositorio y el enlace ya compartido).

### Consumo medido de DeepL (caracteres)
- Práctica larga (1 040 frases, 2 h 06 min de audio): 66 074 caracteres → ~31 400 por hora de audio.
- Llamada de ejemplo del 12-20 (41 frases, ~9 min): 2 963 caracteres (EN 1 962, ES 1 001) → ~19 300 por hora.
- 1 000 000 de caracteres traduciendo **todo**: ~32–52 h de llamada; **la mitad**: ~64–103 h; **1 de cada 5 frases**: ~159–259 h.
  El plan gratuito se anuncia con 500 000 (la cuenta del usuario muestra 1 000 000): con 500 000 las cifras son la mitad.

### Si se pasa a DeepL API Pro (anotado 2026-12-20)
- Precios (**de fuentes de terceros, sin confirmar en DeepL**): ~5,49 USD de cuota mensual + ~25 USD por millón de caracteres; no hay límite de volumen.
  DeepL ofrece "control de costos": un tope mensual (en caracteres o dinero) tras el cual deja de traducir hasta el próximo período.
  Verificar en la página oficial de precios antes de decidir.
- Estimación con la medición propia (19 300–31 400 caract./hora): 80 h/mes traduciendo la mitad ≈ 25–37 USD; 1 de cada 5 frases ≈ 13–18 USD;
  todo ≈ 44–68 USD. Con 160 h/mes, el doble.
- Cambio técnico al pasar a Pro: clave nueva (sin ":fx") → `npx.cmd wrangler secret put DEEPL_KEY --config worker/wrangler.toml`.
  El intermediario elige solo el servidor. El contador muestra "sin tope" si no se fija un límite de costo.
- Pro no guarda los textos ni los usa para entrenar (según la documentación de DeepL); un BAA para HIPAA no está confirmado.

## Avisos inteligentes y archivo de conocimiento (21 dic)

- `src/coach/`: reglas (hold, transferencias, "no interpretes", conversación lateral, shadowing, dial-out, deletreo de apellidos y medicamentos, frases largas, turnos, audio difícil, alergia vs. familia de fármacos, violencia, otro paciente, te hablan a ti, formularios, emergencia, menor de 7, cierre) + motor (sin repetidos, temporizador de hold de 10 min, recordatorios a los 75 y 90 min) + vista (filas compactas que se abren).
- Los textos exactos (frases y líneas de Notes) NO están en el código: salen del archivo de conocimiento que el usuario importa en la pestaña Manual.
- `scripts/build-knowledge-pack.mjs <manual.html> <biblioteca.html>` genera `private/knowledge-pack.json` (ignorado por git) y falla si el coach pide un texto que no existe.
- Pendiente: etiquetas de terminología en las tarjetas (siglas/falsos amigos), glosario de confusiones, importar siglas y medicamentos completos desde Notion (lista confidencial: solo en el archivo local), investigar la caída de precisión del 11 dic, versión y diagnóstico en el pie.
