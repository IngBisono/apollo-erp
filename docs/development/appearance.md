# Apariencia intercambiable del backoffice

Incremento de APOLLO-023 (#12). La paleta neutral inicial se conserva en el tema
claro y se añade un tema oscuro. No define la identidad visual final de Apollo.

`apps/backoffice/src/theme/tokens.css` contiene los colores semánticos y fuentes;
los componentes consumen variables, sin conocer la paleta. La selección vive en
el shell compartido: no cambia formularios de dominio, API, permisos ni backend.
Para ajustar ambas paletas se edita ese archivo, no cada pantalla.

El selector ofrece Sistema, Claro y Oscuro. Por defecto sigue la preferencia del
navegador. Solo guarda `apollo.appearance` en almacenamiento local; no guarda
usuarios, tokens de acceso ni datos del negocio. Si el navegador bloquea ese
almacenamiento, el cambio sigue funcionando durante la sesión. Sistema sigue
cambios de preferencia del sistema; una elección explícita no los hereda.

Verificación: pruebas unitarias de preferencia/persistencia/fallo de storage;
build y tipos; navegador real, teclado, axe AA y captura en 320/768/1024/1440 px,
en ambos temas, sin red externa ni errores de consola. La suite de navegador
existente conserva el flujo HTTP del laboratorio.

Este incremento no completa #12: Storybook, primitives, procedencia de componentes
21st y aceptación visual/accesible de todas las pantallas integradas siguen
pendientes. No incorpora código, fuentes ni dependencias de terceros nuevas.
