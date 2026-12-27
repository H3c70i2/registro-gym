# Registro gym

App para anotar sesiones de gimnasio, comidas, pesajes y medidas desde el celular.

- Los datos se guardan solo en el celular (IndexedDB). Nada se sube a internet.
- Funciona sin conexión y se instala en la pantalla de inicio.
- La pestaña **Datos** carga `rutinas_app.json` y `Dashboard Fitness.html` desde el Excel, y hace respaldos.
- **Datos → Excel** genera el archivo que el Excel importa con **Importar sesiones**.
- **Servidor propio (opcional):** la carpeta `servidor/` trae un servidor gratis para Cloudflare que copia tus datos y los conecta con Claude. También puede traer un entrenador con Gemini dentro de la app. Viene apagado y escondido; los pasos están en [servidor/LEEME.md](servidor/LEEME.md).
- **Animaciones de ejercicios:** la carpeta `anim/` trae, por ejercicio, `<archivo>.webp` (se mueve) y `<archivo>-fija.webp` (quieta). `anim/animaciones.json` dice qué ejercicio usa cada archivo. Para sumar una, copia sus dos archivos y agrégala ahí.

## Créditos y licencias

- **Cuerpo de las animaciones:** basado en [Male Full Body Ecorche](https://sketchfab.com/3d-models/male-full-body-ecorche-ab11ebff89224f03bd75efede1164cf6) y [Skeleton](https://sketchfab.com/3d-models/skeleton-4de7b96a351a4a35b1b6e5415277ff07), de Diego Luján García (@diegoluga), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Preparado con [Anatomy Generator](https://github.com/x6ud/anatomy-generator-blender-addon), de x6ud y colaboradores (MIT). Para Registro gym se modificó la forma, se agregaron músculos y se animó.
- **Videos de técnica:** los enlaces abren [MuscleWiki.com](https://musclewiki.com), que es dueño de sus videos.
