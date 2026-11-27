# Preparación de dependencias de navegador en CI

Registro histórico: desde ADR-0023 (2026-10-29), GitHub Actions está desactivado. Se conservan el helper y sus pruebas unitarias; el aprovisionamiento actual sigue [la guía de validación local](local-validation.md), sin ejecutar este helper restringido a GitHub sobre la máquina de desarrollo.

Las ejecuciones del frontend para `000b2a0` y `84d66d3` agotaron su tiempo durante
APT, antes de ejecutar E2E: los logs muestran esperas del mirror Ubuntu de Azure.
El backend sí completó los mismos controles de navegador en otros runners.

Se aplica una preparación limitada al runner Linux de GitHub, invocada
expresamente como root antes de instalar Playwright. Establece un reintento y
15 segundos de espera HTTP/HTTPS, y publica la configuración efectiva con
`apt-config dump`. No cambia mirrors, fuentes, claves, TLS, verificación de
firmas, tests ni protecciones de GitHub. La máquina local no recibe cambios.
El archivo propio se crea con exclusividad; no sobrescribe configuración ajena.

La medida sigue la mitigación de las
[imágenes oficiales de GitHub](https://github.com/actions/runner-images/blob/main/images/ubuntu/scripts/build/configure-apt.sh)
y las opciones documentadas por
[Ubuntu APT](https://manpages.ubuntu.com/manpages/noble/man5/apt.conf.5.html).
Limita esperas, pero no garantiza disponibilidad de una red externa. Solo una
ejecución completa del head exacto puede demostrar la instalación y los E2E.
En `ede2c886ab051a5f3c9624b429535df7dbb2efeb`, los jobs frontend-lab
`113078289775` y core-foundation `113078289569` mostraron esos valores efectivos,
instalaron Chromium y aprobaron las 13 pruebas existentes de navegador en ambos.
La configuración quedó integrada mediante PR #83; no cambia máquinas de desarrollo.
Este ajuste no completa el pipeline de despliegue/rollback de APOLLO-024.
