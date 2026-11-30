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

El script clásico local `public/appearance-boot.js` aplica la preferencia en el
head, antes del bundle y del primer pintado de estilos, para evitar un destello
claro al cargar el tema oscuro. No es remoto, no hace solicitudes de negocio y
no contiene credenciales. React conserva la selección y los cambios posteriores.
La prueba de navegador detiene el bundle y comprueba el tema y fondo antes de
permitir su ejecución, con preferencias explícitas y de sistema contrarias.

Los imports CSS viven en el entrypoint de la aplicación. El generador de
documentación concatena tokens y estilos como texto estático; conserva el rechazo
de `@import`, URLs y cierres de style, así como su CSP sin scripts ni red.

Verificación: pruebas unitarias de preferencia/persistencia/fallo de storage;
build y tipos; navegador real, teclado, axe AA y captura en 320/768/1024/1440 px,
en ambos temas, sin red externa ni errores de consola. La suite de navegador
existente conserva el flujo HTTP del laboratorio.

El [catálogo local](design-catalog.md) añade componentes compartidos e historias
sobre estos mismos tokens e incluye una selección de 21st con procedencia fijada.
La aceptación visual/accesible de todas las pantallas integradas sigue pendiente;
ninguno de los incrementos completa por sí solo #12 o M1.
