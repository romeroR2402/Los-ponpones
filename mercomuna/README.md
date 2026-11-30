# Tiendas Mercomuna cerca

App para encontrar los comercios que aceptan vales **Mercomuna** más cercanos a ti y cómo llegar. Se instala en el celular como las demás apps del sitio.

**Link:** https://ponpones.appsromero.com/mercomuna/

## App para Android
- Descarga: https://ponpones.appsromero.com/mercomuna/mercomuna.apk (también en GitHub → Releases → `mercomuna-app`).
- La compila GitHub Actions (`.github/workflows/mercomuna-apk.yml`) cada vez que cambia algo en `mercomuna/`. El proyecto está en `mercomuna/android/`.
- La app abre este mismo buscador desde el sitio (siempre la lista más nueva); sin internet abre la copia que trae dentro.
- En iPhone no se instalan APK: abre el link en Safari → Compartir → **Agregar a inicio**.

## Cómo se usa
1. Toca **📍 Usar mi ubicación** (el celular pide permiso) o escribe tu **código postal** o **colonia**.
2. Salen las tiendas ordenadas de la más cercana a la más lejana. Puedes filtrar por tipo (abarrotes, pollería, farmacia…) o buscar por nombre.
3. **Cómo llegar** abre Google Maps con la ruta a pie; **Ver en el mapa** muestra el lugar.

## De dónde salen los datos
- `stores.json` es una copia del directorio público https://comercios-mercomuna.cdmx.gob.mx/ (22,931 comercios, 30 de noviembre de 2026).
- Ese directorio no trae coordenadas, así que cada tienda se ubica por el centro de su **código postal** (OpenStreetMap / Nominatim). La distancia es aproximada; la dirección exacta la resuelve Google Maps.
- Formato: `{asOf, g: [giros], a: [alcaldías], c: {cp: [lat, lng]}, s: [[nombre, dirección, colonia, iAlcaldía, iGiro, lat, lng]]}`.

## Al actualizar
- Reemplaza `stores.json` y sube la versión de caché en `sw.js` (`mercomuna-vN`).
- No es una app oficial del Gobierno de la CDMX.
