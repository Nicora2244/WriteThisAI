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
