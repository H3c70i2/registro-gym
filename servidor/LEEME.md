# Servidor propio de Registro gym (conector con Claude)

Un servidor pequeño y gratis en Cloudflare que guarda una copia de tus datos de la app y se los muestra a Claude como **conector**. Con él Claude puede ver tus sesiones, comidas, pesajes, medidas y ciclos, y crear o cambiar rutinas, planes semanales y ciclos que después aparecen en la app.

- Es solo tuyo. La app de tus amigos no cambia: la opción viene escondida y apagada.
- La clave **no** está en este repositorio. Vive solo en Cloudflare, en tu celular y la escribes una vez al conectar Claude.
- Las fotos de progreso no se suben. Las que le mandas al entrenador de la app (paso 5) pasan por el servidor hacia Google y el servidor no las guarda.

## 1. Crear el servidor en Cloudflare (una sola vez, unos 10 minutos)

1. Crea una cuenta gratis en <https://dash.cloudflare.com/sign-up>.
2. En el menú de la izquierda entra a **Compute (Workers)** → **Workers & Pages** y aprieta **Create**.
3. Elige **Import a repository** (o el botón de **GitHub**), conecta tu cuenta de GitHub y elige el repositorio **registro-gym**.
4. En la configuración:
   - **Project name**: `registro-gym-servidor` (tiene que ser exactamente este).
   - **Root directory** (en *Advanced settings* / *Build settings*): `servidor`
   - Lo demás déjalo como viene. Aprieta **Create and deploy** / **Save and Deploy**.
5. Cuando termine, entra al Worker → **Settings** → **Variables and Secrets** → **Add**:
   - Tipo: **Secret**
   - Nombre: `CLAVE`
   - Valor: una clave larga que inventes (mínimo 12 caracteres; mejor 20 o más, con letras y números). Guárdala en tu gestor de claves.
   - Aprieta **Deploy** / **Save**.
6. Copia la dirección del Worker, que se ve así: `https://registro-gym-servidor.TU-NOMBRE.workers.dev`. Si la abres en el navegador debe decir «Servidor de Registro gym funcionando».

Cada vez que cambie el código de la carpeta `servidor` en la rama principal, Cloudflare lo vuelve a publicar solo. Tus datos y la clave se mantienen.

## 2. Conectar la app del celular

1. Abre la app una vez con `?servidor` al final de la dirección, por ejemplo `https://h3c70i2.github.io/registro-gym/?servidor`. Eso deja visible la opción solo en tu celular.
2. Ve a **Datos** → **Metas y ajustes** y baja hasta **Conectar con mi servidor**.
3. Pega la dirección del Worker y la clave, y aprieta **Conectar**. La primera vez sube todo lo que tienes.

Desde ahí se sincroniza solo al abrir la app y unos segundos después de cada cambio. Si Claude te arma una rutina, aparece la próxima vez que abras la app con internet. También está el botón **Sincronizar ahora**.

## 3. Agregar el conector en Claude

1. En Claude ve a **Configuración** → **Conectores** → **Agregar conector personalizado**.
2. Nombre: `Registro gym`. URL: la dirección del Worker con `/mcp` al final, por ejemplo `https://registro-gym-servidor.TU-NOMBRE.workers.dev/mcp`. Deja vacíos los campos de OAuth.
3. Aprieta **Agregar** y luego **Conectar**. Se abre una página que pide tu clave: escríbela y aprieta **Permitir**.

Listo. Prueba con algo como «Mira mis últimas sesiones y dime cómo voy en sentadilla» o «Créame un ciclo de fuerza de 8 semanas con 4 días por semana».

## 4. Conectar Gemini (opcional)

1. En Gemini (web) ve a **Configuración** → **Conectores** (o **Servicios conectados**) → **+ Personalizado**.
2. URL del servidor MCP: la misma dirección con `/mcp` al final.
3. En **Mostrar más** / configuración adicional escribe **Client ID**: `gemini` y **Client secret**: cualquier texto (por ejemplo `gemini`). Gemini no se registra solo, por eso van a mano; la seguridad la da tu clave.
4. Aprieta **Siguiente** / **Conectar**. Se abre la misma página que pide tu clave: escríbela y aprieta **Permitir**.

## 5. Entrenador con Gemini dentro de la app (opcional)

Un chat en la pestaña **Hoy**: le escribes o le mandas una foto (plato, báscula, reloj), él lee tus datos y te muestra lo que va a anotar. Se guarda solo cuando aprietas **Guardar**.

1. Entra a <https://aistudio.google.com/apikey> con tu cuenta de Google y aprieta **Create API key**. Cópiala. No actives la facturación si quieres quedarte en el nivel gratis.
2. En Cloudflare entra al Worker → **Settings** → **Variables and Secrets** → **Add**:
   - Tipo: **Secret**
   - Nombre: `GEMINI_API_KEY`
   - Valor: la clave que copiaste. Aprieta **Deploy** / **Save**.
3. Cierra y vuelve a abrir la app con internet. En **Hoy** aparece la tarjeta **Entrenador**.

- **Privacidad:** en el nivel gratis Google puede usar lo que mandas (mensajes, fotos y los datos que él consulta) para mejorar sus productos. En el pagado no.
- **Cupo:** el nivel gratis tiene un límite por minuto y por día, que ves en AI Studio. Cada mensaje gasta varios pedidos, porque primero consulta tus datos. Si se acaba, la app te avisa.
- **Qué anota:** comidas, agua, sueño, cardio, pasos y pesajes. Rutinas, planes y ciclos los puede ver, pero no cambiar.
- **Personalizarlo:** en la app, **Datos** → **Metas y ajustes** → **Personalizar entrenador**. Escribe ahí tu objetivo, cómo entrenas y qué comes; lo usa desde el mensaje siguiente. El texto queda solo en tu servidor. Pedir confirmación antes de guardar es fijo y no se cambia desde ahí.
- **Segundo punto de vista:** Claude ve lo que anotaste con Gemini (marcado `anotado_con: gemini`) y puede leer esa conversación con `ver_chat_app`.
- **Cambiar de modelo:** `MODELOS_GEMINI` en `wrangler.toml`, en orden de preferencia. Para usar otro proveedor se agrega en `src/ia.js`.
- **Apagarlo:** borra el secreto `GEMINI_API_KEY`.

## Qué puede hacer Claude

| Herramienta | Qué hace |
| --- | --- |
| `resumen` | Vista general: rutinas, plan activo, ciclo en curso, últimas sesiones, último peso |
| `ver_sesiones` | Sesiones anotadas en la app, con series, peso, reps y RIR |
| `ver_comidas` | Comidas con gramos, calorías y macros por día |
| `ver_diario` | Agua, suplementos, cardio, pasos, sueño, molestias y medidas |
| `ver_pesajes` | Pesajes de la báscula |
| `ver_historial_excel` | Las tablas del Excel que cargaste desde el Dashboard |
| `ver_ajustes` | Tus metas de comida, agua, sueño y series por músculo |
| `ver_rutinas`, `ver_planes`, `ver_ciclos` | Lo que tienes armado |
| `buscar_ejercicios` | Nombres exactos de la base de ejercicios |
| `guardar_rutina`, `borrar_rutina` | Crear, cambiar, renombrar o borrar rutinas |
| `guardar_plan`, `activar_plan`, `borrar_plan` | Planes semanales |
| `guardar_ciclo`, `borrar_ciclo` | Ciclos (mesociclos) |
| `guardar_pesaje` | Anotar un pesaje de la báscula (por ejemplo leído de una captura de Huawei Salud) |
| `buscar_alimentos`, `guardar_comida` | Anotar comidas con gramos y macros. Desde una foto del plato, Claude estima y te muestra la lista antes de guardar |
| `guardar_agua`, `guardar_sueno`, `guardar_cardio`, `guardar_pasos` | Anotar agua, sueño, cardio y pasos del día |
| `ver_rangos_volumen`, `cambiar_rangos_volumen` | Ver y cambiar las series por semana de cada grupo muscular. Antes de guardar te muestra el antes y después y espera tu sí |
| `ver_turnos` | Calendario de turnos de trabajo y en qué gym toca cada día |
| `ver_chat_app` | Lo que conversaste con el entrenador Gemini de la app |
| `ver_documento` | Un documento crudo de la app, si lo demás no alcanza |

Claude no borra sesiones, comidas ni pesajes. Lo que anota (pesajes, comidas, agua, sueño, cardio, pasos) aparece en la app como si lo hubieras escrito tú, y no se duplica si lo pides dos veces. Las comidas que no están en la base de alimentos guardan los macros que estimó Claude.

## Seguridad

- Si crees que alguien supo tu clave, cámbiala en Cloudflare (paso 1.5). Claude se desconecta solo y tienes que conectarlo de nuevo, y en el celular desconectas y vuelves a conectar con la clave nueva.
- Después de 10 intentos con la clave equivocada en una hora, el servidor no acepta más intentos por un rato.
- Para dejar de usarlo: en la app aprieta **Desconectar**, quita el conector en Claude y borra el Worker en Cloudflare.

## Para programadores

```bash
cd servidor
npm install
echo 'CLAVE="clave-de-prueba-123456"' > .dev.vars
npx wrangler dev                  # servidor local en http://127.0.0.1:8787
node prueba/prueba.mjs ../base.json   # prueba de punta a punta (en otra terminal)
node prueba/entrenador.mjs        # el entrenador, con un Gemini de mentira (levanta su propio servidor)
```

- `/api/estado`, `/api/cambios?desde=N` y `/api/subir`: la app, con `Authorization: Bearer <CLAVE>`.
- `/api/entrenador` (GET y POST), `/guardar`, `/descartar`, `/limpiar` y `/reglas`: el chat de la app, con la misma clave.
- `/mcp`: el conector (MCP por HTTP, sin sesiones). Entra con OAuth (registro dinámico + PKCE, la página `/authorize` pide la clave) o con la clave directa en `Authorization: Bearer`.
- Los datos viven en un Durable Object con SQLite: un documento por fila, gana la escritura más nueva.
