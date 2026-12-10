# Protocolo privado de custodia Linux

El proceso corre como la cuenta de control con sus UID y GID ordinarios y
recibe uno o dos anclajes como ternas `ruta-absoluta dev ino`. El llamador
valida el perfil y la cadena de ancestros antes de suministrar las identidades.
El adaptador mantiene abiertos los anclajes hasta que termina. El primer
anclaje tiene ID 0 y, si se facilita un segundo, su ID es 1.

Los comandos usan una línea delimitada por tabuladores. Las respuestas
terminan con `OK\n`. Si falla una comprobación, el proceso termina con estado
1 y un diagnóstico de operación y errno. El llamador valida tanto la respuesta
como la salida del proceso antes de confirmar cambios. El canal solo admite
un comando a la vez.

| Comando | Argumentos | Respuesta antes de `OK` |
| --- | --- | --- |
| Inicio | Anclajes como argumentos de proceso | Una línea de metadatos por anclaje |
| `list` | ID de directorio | Líneas `ino TAB nombre`, sin orden garantizado |
| `dir` | ID padre, nombre, inodo observado | Metadatos e ID de directorio, en dos líneas |
| `stat` | ID padre, nombre, inodo observado | Metadatos |
| `read` | ID padre, nombre, inodo observado | Metadatos seguidos de exactamente los bytes indicados |
| `mkdir` | ID padre, nombre, GID, modo | Metadatos e ID de directorio, en dos líneas |
| `write` | ID padre, nombre, GID, modo, longitud, seguidos de los bytes | Metadatos |
| `rename` | ID padre, nombre, inodo observado, ID padre de destino, nuevo nombre | Vacía tras mover un archivo o directorio sin reemplazo, comprobar la identidad y sincronizar ambos padres |
| `publish` | Igual que `rename`, para directorios | Vacía tras comprobar la identidad. El llamador verifica el árbol y sincroniza ambos padres con `sync` |
| `remove` | ID padre, nombre, inodo observado | Vacía tras retirar un archivo regular o directorio vacío y sincronizar su padre |
| `sync` | ID de directorio | Vacía tras sincronizar el directorio |
| `flush` | ID padre, nombre, inodo observado | Vacía tras comprobar la identidad de un archivo regular y sincronizar su contenido. El llamador sincroniza el padre con `sync` |

Los metadatos son `tipo dev ino uid gid modo tamaño`, separados por espacios.
El tipo es `d` para directorio o `f` para archivo regular de un enlace. Los
enteros van en decimal, incluido el modo. Los nombres son componentes
individuales. El caller aplica el contrato de nombres de respaldo y la
política de modos y propietarios específica de la operación.

Una lectura entrega bytes desde el mismo descriptor que verificó. La
respuesta de éxito certifica que el objeto y sus metadatos permanecieron
estables hasta terminar de transmitirlo: el proceso vacía la salida y comprueba
la estabilidad después, nunca antes. Un `list` solo termina con `OK` si el
directorio anclado conserva identidad, `mtime` y `ctime` tras enumerar; si no,
el proceso falla sin `OK`.

Los límites cubren el formato de respaldo: rutas relativas de hasta 3072 bytes
(1024 unidades UTF-16 de hasta 3 bytes), 512 niveles y componentes de hasta 255
bytes por el `NAME_MAX` del sistema de archivos. El consumidor debe conservar los
bytes como provisionales hasta recibir el éxito.

La extracción exige un anclaje privado `0700` del control. Crea los archivos
con `openat2` desde el anclaje y la ruta relativa completa, y los directorios
con `mkdirat` sobre el padre validado, comprobando después que el directorio
resuelve desde el anclaje (si no, lo retira y falla). Nunca abre un archivo de
destino existente para escritura. La exclusión de escritores debe impedir que
se mueva el padre durante `mkdirat()` y durante la publicación. El renombrado usa
`RENAME_NOREPLACE` relativo a ambos padres abiertos. Si falla tras el
renombrado, el resultado es incierto y el consumidor debe reconciliar el
inodo en ambas ubicaciones antes de reintentar. Se requiere exclusión de
escritores porque Linux resuelve el último componente de `renameat2` por
nombre incluso con ambos padres abiertos.

El llamador del diario transmite en el descriptor 3 el mismo bloqueo abierto
por el controlador. El adaptador lo mantiene durante la sesión para impedir
que una operación en curso sobreviva a la exclusión si muere el controlador.
