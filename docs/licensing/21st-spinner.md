# Spinner seleccionado mediante 21st

Revisión por componente de APOLLO-023. Esta selección no atribuye una licencia
común a todo 21st ni autoriza copiar otras piezas, demos o recursos.

| Dato | Evidencia fijada |
| --- | --- |
| Descubrimiento | [Spinner de shadcn en 21st](https://21st.dev/@shadcn/components/spinner) |
| Autor/publicador | shadcn / shadcn-ui; la ficha enlaza la documentación oficial |
| Fuente canónica | `shadcn-ui/ui`, commit `8f04138777c1b6996e709993362a7b0a12888ecf` |
| Archivo | `apps/v4/registry/bases/base/ui/spinner.tsx` |
| Licencia | MIT; copyright (c) 2023 shadcn, del `LICENSE.md` del mismo commit |
| Fuente conservada | `texts/494f71fd2733709d0e43be44e3353d9df215b370137af0195251cbdfdcc9e17b.txt` |
| Aviso redistribuido | `apps/backoffice/public/licenses/shadcn-ui.txt` |
| SHA-256 del aviso | `1564074e13439397221ffd522e2e504d56561994a23d371aa5e3ad43e4f5423f` |
| Adaptación | `apps/backoffice/src/components/Spinner.tsx`, hash vigente en el ledger |

La ficha, licencia y fuente se verificaron antes de copiar. El original es el
componente del registro; no se copiaron ejemplos, textos promocionales, imágenes
ni código de demostración. La revisión fija el componente detrás del enlace de
21st y no afirma que una ficha mutable siempre contenga esos mismos bytes.

## Dependencias y cambios

El registro usa `cn`, clases Tailwind y un `IconPlaceholder` que selecciona entre
varias familias. Apollo mantiene únicamente la alternativa Lucide LoaderCircle
ya instalada, las clases CSS propias y el tamaño heredado de la interfaz. No se
instalan cn, Tailwind, animadores ni otros paquetes runtime para esta adaptación.

Se conserva `data-slot="spinner"`, la posibilidad de aportar atributos SVG y el
estado accesible independiente. La etiqueta por defecto es «Cargando». En botones
y paneles que ya tienen texto se usa modo decorativo para evitar anuncios
duplicados. La rotación CSS se detiene con `prefers-reduced-motion: reduce`.
El componente no hace solicitudes, lee almacenamiento ni maneja credenciales.

## Verificación

Pruebas de nombre accesible, uso decorativo y anuncio único; historias compiladas
en ambos temas y cuatro anchos, axe AA, teclado, consola/red y cambio real de la
preferencia de movimiento en navegador. El indicador se consume desde los
botones pendientes y paneles de carga existentes.

`scripts/legal/fragments.mjs` declara las dos piezas revisadas (Atomic Input y
este Spinner). El colector y el inventario consumen esa misma lista. La evidencia
vincula el archivo original conservado, aviso y adaptación; controles negativos
rechazan fuente ausente/alterada y adaptación alterada. Las fuentes y avisos se
conservan en el ledger/SBOM; la revisión de distribución comercial sigue pendiente.

Fuentes: [componente fijado](https://github.com/shadcn-ui/ui/blob/8f04138777c1b6996e709993362a7b0a12888ecf/apps/v4/registry/bases/base/ui/spinner.tsx),
[licencia fijada](https://github.com/shadcn-ui/ui/blob/8f04138777c1b6996e709993362a7b0a12888ecf/LICENSE.md),
[documentación enlazada por 21st](https://ui.shadcn.com/docs/components/spinner).
