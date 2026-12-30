# PostAIs v2.2.1

## Importación y exportación de favoritos

- Corregida la importación de archivos `postais.favoriteEndpoints.v2`, que v2.2.0 rechazaba.
- La exportación incluye endpoints base y endpoints completos, con el estado de su check de seguridad. Los archivos anteriores (`postais.favoriteBaseEndpoints.v1`) siguen siendo compatibles.

## Favoritos y navegación

- Favoritos e Historial se abren desde la parte superior y al volver a Inicio se recupera la posición anterior.
- Las listas de Favoritos aparecen plegadas y se despliegan al hacer clic o al usar el buscador.
- El buscador filtra también los endpoints completos favoritos.
- Nuevas flechas en el borde derecho para ir arriba o abajo del todo.

## Constructor de endpoints

- Los endpoints anteriores se pueden plegar dejando visible el último. Configuración permite hacerlo automáticamente al superar un número de endpoints (desactivado por defecto).
- Al sustituir, la vista se sitúa en el endpoint sustituido; al añadir, el constructor permanece en su posición.

## Distribución

- Vite ignora también los temporales `*.tmp`.
- Portable Windows: `PostAIs-portable.zip`.
- SHA-256: `7A64B76487A29C7A16F11B5A22AB2596F8FEC2434EE81BEE6DCD6D2BE0EEE440`.
