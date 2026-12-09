# WriteThisAI — transcriptor de llamadas (EN/ES)

Página web que transcribe en vivo el audio de una pestaña de Chrome (la llamada),
del micrófono o de un archivo de práctica. Detecta automáticamente inglés o español
en cada frase y resalta números, dosis, frecuencias, alergias y preguntas.

**Privacidad:** el modelo (Whisper) corre dentro del navegador, en la GPU de este
computador. El audio y el texto no salen del PC y no se guardan: viven solo en la
pestaña y desaparecen al cerrarla o con "Borrar todo". Lo único que el navegador
guarda es el modelo descargado, para no bajarlo cada vez.

**Usar en línea:** https://nicora2244.github.io/WriteThisAI/ (desde cualquier PC con Chrome o Edge).
Se publica sola con cada cambio en `main` (GitHub Actions → GitHub Pages).

## Cómo correrla en local

```bash
npm install
npm run estable    # versión fija para usar en llamadas → http://localhost:4173
npm run dev        # versión de desarrollo → http://localhost:5173 (se recarga al cambiar el código)
```

Usa **4173** en las llamadas: no se recarga mientras se programa en 5173.

1. Elige el modelo y pulsa **Cargar modelo** (la primera vez descarga 150 MB–1 GB).
2. **🎧 Audio de la llamada** → en el diálogo de Chrome elige la pestaña de la llamada
   y marca **Compartir audio de la pestaña**. Sigues escuchando la llamada normalmente.
3. Para practicar: **🎤 Micrófono** o **📁 Archivo de práctica** (con "🔇 sin sonido"
   marcado, el archivo se transcribe sin reproducirse por los parlantes).
4. **📋 Copiar texto** copia la transcripción al portapapeles; **🗑 Borrar todo** la elimina.

## Traducción con DeepL (opcional)

Botón **🌐** por frase o por turno, a través de un intermediario privado (Cloudflare Worker) que
guarda tu clave de DeepL. Solo se envía la frase que traduzcas. Configuración: [`docs/DEEPL.md`](docs/DEEPL.md).

## Desarrollo

```bash
npm test                                   # pruebas (segmentador, resaltado, filtros)
npm run typecheck
node scripts/transcribe-file.ts test-audio/dialogo-simulado-1.wav base   # prueba sin navegador (CPU, sin sonido)
```

- `src/audio/capture.ts` — captura de pestaña / micrófono / archivo → 16 kHz mono.
- `src/core/segmenter.ts` — corta el audio en frases por pausas (VAD por energía).
- `src/asr/whisper.ts` — Whisper con detección de idioma restringida a EN/ES.
- `src/asr/worker.ts` — corre el modelo en un Web Worker, una frase a la vez.
- `src/core/highlight.ts` — resaltado de datos clave y preguntas.

Requiere Chrome o Edge recientes (WebGPU). Sin WebGPU funciona en CPU, mucho más lento.
