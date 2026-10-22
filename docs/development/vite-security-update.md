# Actualización de seguridad del frontend

El 22 de octubre de 2026, el control `npm audit` bloqueó las propuestas #123
y #126 por seis avisos asociados a Vite 8.3.2. Las pruebas y compilación
pasaron; el fallo corresponde a la auditoría de dependencias.

Se fija Vite 8.3.5, sin modificar sus fuentes ni cambiar los controles CI.
El lock y SBOM incluyen los cambios transitivos requeridos: Rolldown y sus
binarios opcionales, tipos OXC, PostCSS y Nanoid. Todos estos paquetes
declaran MIT. Los binarios opcionales de Android de Rolldown son herramientas
de compilación multiplataforma; no habilitan ni incorporan NativePHP móvil.

Fuentes: [versión Vite 8.3.5](https://github.com/vitejs/vite/releases/tag/v8.3.5)
y [aviso que identifica Vite 8.3.2 como afectado](https://github.com/advisories/GHSA-698v-4r3x-3vcv).
El informe npm relaciona además GHSA-r825-w8mm-5pxw, GHSA-587h-7wmj-h5pm,
GHSA-9jrq-w75r-8gcw, GHSA-rq7h-c2jc-7f22 y GHSA-vfpm-58rq-9qcg.

La aceptación requiere auditoría limpia, coherencia del SBOM, pruebas unitarias,
formato/tipos/build y navegador del laboratorio en un puerto privado de prueba.
Los cuatro controles de GitHub deben aprobar el commit final antes del merge.
Este parche no completa M1 ni demuestra ausencia de vulnerabilidades futuras.
