# Traducción con DeepL en WriteThisAI

El botón **🌐** de cada frase (y **🌐 turno**) la traduce con DeepL: las frases en inglés salen
en español (con trato de "usted") y las frases en español, en inglés.

## Cómo funciona

```
WriteThisAI (tu navegador)  →  tu intermediario privado (Cloudflare Worker)  →  DeepL
```

- DeepL no deja que una página web lo llame directamente, y la clave de API no puede estar en
  el código de la página (es público). Por eso hay un **intermediario**: un programa diminuto
  que guarda la clave y solo atiende a quien conozca tu **clave de acceso**.
- **Solo se envía la frase en la que pulses 🌐.** Nada se traduce solo.
- El intermediario no guarda ni registra el texto (`worker/deepl-proxy.ts`, con los registros
  de Cloudflare desactivados en `worker/wrangler.toml`).
- El pie de la página cambia para avisarte: "Solo las frases en las que pulses 🌐 se envían a DeepL".

## Antes de empezar: qué cuenta de DeepL

- **API Free** (gratis, 500 000 caracteres al mes): es lo mismo que ya usas en la web gratuita.
  Los términos de DeepL para los servicios gratuitos prohíben procesar contenido con datos
  personales o confidenciales, y no está claro qué retención aplica a la API gratuita.
  Úsala solo si tu agencia ya aprueba el DeepL gratuito, como me dijiste.
- **API Pro** (de pago): DeepL dice que no guarda los textos de forma permanente ni los usa para
  entrenar. No confirmé que ofrezcan un contrato HIPAA (BAA) para la API: pregúntalo a DeepL
  antes de usar datos de pacientes.

La clave de API Free termina en `:fx`; el intermediario lo detecta solo.

## Configuración (una sola vez, ~10 minutos)

Hazlo tú en tu terminal: las claves se escriben ahí y no pasan por el chat ni por el repositorio.

1. **Cuenta de DeepL API:** entra a <https://www.deepl.com/developers>, crea la cuenta, elige
   **API Free** y copia tu **clave de autenticación**.
2. **Cuenta de Cloudflare** (gratis): <https://dash.cloudflare.com/sign-up>.
3. En una terminal, dentro de la carpeta del proyecto:

   ```bash
   npx wrangler login
   npx wrangler deploy --config worker/wrangler.toml
   ```

   El segundo comando imprime la dirección del intermediario, algo como
   `https://writethisai-deepl.TU-CUENTA.workers.dev`. Cópiala.

4. Guarda las dos claves como secretos (te las pide en la terminal, pégalas ahí):

   ```bash
   npx wrangler secret put DEEPL_KEY --config worker/wrangler.toml     # la clave de DeepL
   npx wrangler secret put APP_TOKEN --config worker/wrangler.toml    # una frase larga que inventes
   ```

   `APP_TOKEN` es tu **clave de acceso**: sin ella nadie más puede gastar tu cupo de DeepL.
   Usa una frase larga y que no uses en otro lado.

5. En WriteThisAI pulsa **🌐 DeepL**, pega la dirección y tu clave de acceso, y pulsa
   **Guardar y probar**. Si todo está bien verás
   "✓ Conectado · usados 0 de 500 000 caracteres este mes".

La clave de acceso se mantiene solo en memoria (se pierde al cerrar la pestaña) a menos que
marques **Recordar la clave en este navegador**. No marques eso en un PC que no sea tuyo.

## Si algo falla

| Mensaje | Qué hacer |
|---|---|
| Clave de acceso incorrecta | Revisa el `APP_TOKEN` (puedes cambiarlo repitiendo el paso 4) |
| Esta página no está autorizada | La dirección de la página no está en `ALLOWED_ORIGINS` de `worker/wrangler.toml`; agrégala y repite el `deploy` |
| El intermediario no tiene las claves | Falta el paso 4 |
| DeepL rechazó la clave de API | Revisa `DEEPL_KEY` |
| Se acabó el cupo mensual | Espera al próximo mes o pasa a API Pro |
| No se pudo conectar | Revisa la dirección (debe empezar con `https://`) y tu internet |

El botón **🌐 DeepL** muestra cuánto cupo has usado cada vez que pulsas **Guardar y probar**.
