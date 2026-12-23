# Registro gym

App para anotar sesiones de gimnasio, comidas, pesajes y medidas desde el celular.

- Los datos se guardan solo en el celular (IndexedDB). Nada se sube a internet.
- Funciona sin conexión y se instala en la pantalla de inicio.
- La pestaña **Datos** carga `rutinas_app.json` y `Dashboard Fitness.html` desde el Excel, y hace respaldos.
- **Datos → Excel** genera el archivo que el Excel importa con **Importar sesiones**.
- **Servidor propio (opcional):** la carpeta `servidor/` trae un servidor gratis para Cloudflare que copia tus datos y los conecta con Claude. También puede traer un entrenador con Gemini dentro de la app. Viene apagado y escondido; los pasos están en [servidor/LEEME.md](servidor/LEEME.md).
