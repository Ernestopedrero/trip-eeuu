# 📱 Guía de Publicación y Sincronización en Vivo — Navidad en EEUU (Boston & NYC)

Tu itinerario ahora es una **App Móvil instalable (PWA)** con:
- Modo pantalla completa en **iPhone y Android** (sin necesidad de App Store ni Google Play)
- **Modo sin conexión (offline)**: el Service Worker guarda la app, el itinerario, las librerías y los mapas visitados para usarlos en el avión o en el metro
- **Sincronización en tiempo real** entre los móviles de todos tus compañeros de viaje (reservas, gastos, checklist, favoritos, hoteles y tipo de cambio)
- **Enlace mágico para compartir** en 1 toque por WhatsApp, AirDrop o el menú de compartir del móvil

---

## Paso 1: Activar la sincronización en vivo gratis (3 minutos)

1. Entra en [Firebase Console](https://console.firebase.google.com) e inicia sesión con tu cuenta de Google.
2. Haz clic en **Crear un proyecto** (por ejemplo `viaje-eeuu-navidad`); puedes desactivar Google Analytics para hacerlo más rápido.
3. En el menú izquierdo, ve a **Compilación (Build) → Realtime Database → Crear base de datos**.
4. Elige una región (por ejemplo `europe-west1` o `us-central1`) y selecciona **Comenzar en modo de prueba** (plan gratuito Spark, no pide tarjeta).
5. Copia la URL de tu base de datos que aparece arriba (tendrá un formato como `https://viaje-eeuu-navidad-default-rtdb.europe-west1.firebasedatabase.app`).
6. Abre el archivo **`sync-config.js`** de esta carpeta y pega ahí tu URL:
   ```js
   window.VIAJE_SYNC_CONFIG = {
     firebaseDatabaseUrl: 'https://TU-PROYECTO-default-rtdb.europe-west1.firebasedatabase.app',
     defaultTripCode: 'NAVIDAD-EEUU-2026'
   };
   ```
   *(Consejo: en Firebase → **Realtime Database → Reglas**, amplía la fecha de caducidad para cubrir todo tu viaje hasta febrero de 2027 y limita el acceso solo a `/trips/$tripId`:)*
   ```json
   {
     "rules": {
       "trips": {
         "$tripId": {
           ".read": "now < 1801440000000",
           ".write": "now < 1801440000000"
         }
       }
     }
   }
   ```
   *(También puedes saltarte la edición de `sync-config.js` y pegar la URL directamente dentro de la app en **Útiles → Hoteles/Sync**.)*

---

## Paso 2: Publicar la app online gratis (1 minuto)

Las apps PWA necesitan un enlace **HTTPS** para poder instalarse en el móvil. Elige la opción más cómoda:

### Opción A — Netlify Drop (la más rápida, sin instalar nada)
1. Entra en [app.netlify.com/drop](https://app.netlify.com/drop).
2. Arrastra y suelta la carpeta completa `viaje` dentro de la página.
3. En unos segundos tendrás tu enlace HTTPS gratuito (ej. `https://tu-viaje.netlify.app`).
4. *(Inicia sesión en una cuenta gratuita de Netlify para que el enlace no caduque).*

### Opción B — Vercel
1. Entra en [vercel.com](https://vercel.com) e importa un repositorio de GitHub con esta carpeta.
2. El archivo `vercel.json` ya viene configurado.

### Opción C — GitHub Pages
1. Sube esta carpeta a un repositorio de GitHub.
2. Ve a **Settings → Pages → Deploy from branch (`main` / root)**.
3. Tu app quedará publicada en `https://<tu-usuario>.github.io/<nombre-repo>/`.

---

## Paso 3: Compartir e instalar en el móvil de tus compañeros

1. Abre tu enlace HTTPS publicado desde el móvil.
2. Pulsa el botón rojo **🤝** en el mapa (o **Compartir** en la cabecera de *Itinerario*).
3. Pulsa **"Compartir con compañeros de viaje"** o **"💬 WhatsApp"** para enviar el enlace mágico:
   - Si activaste la sincronización en vivo, al abrir el enlace tus compañeros se conectarán automáticamente a la misma sala del viaje.
   - Incluso sin Firebase configurado, el enlace incluye una copia de tus hoteles, reservas y checklist actuales.
4. **Cómo instalarla como app en pantalla completa:**
   - **iPhone (Safari):** pulsa el botón **Compartir** (⬆️) abajo → **"Añadir a pantalla de inicio"** ➕.
   - **Android (Chrome):** pulsa **"⬇️ Instalar App"** dentro del panel de compartir (o menú `⋮` → **"Instalar aplicación"**).
