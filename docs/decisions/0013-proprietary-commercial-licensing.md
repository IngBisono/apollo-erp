# ADR-0013: Licenciamiento propietario y distribución comercial

- Estado: Aceptado
- Fecha: 2026-10-02

## Contexto

Apollo se desarrolla inicialmente para Alcega Travel, pero podrá licenciarse a otros operadores turísticos. El propietario necesita conservar gobierno sobre el código, las versiones y la distribución sin incumplir licencias de terceros.

## Decisión

Apollo será software propietario con repositorio privado bajo la cuenta personal aprobada del propietario. Se comercializará mediante licencias de uso y, cuando corresponda, como aplicación a medida administrada o sistema personalizado bajo licencia.

El código fuente de Apollo no se publica por defecto. Cada distribución deberá conservar `THIRD_PARTY_NOTICES`, SBOM, procedencia y las obligaciones específicas de dependencias MIT, Apache, BSD, ISC, LGPL o MPL admitidas por ADR-0004. Los archivos o componentes copyleft que deban ofrecer fuente se entregarán conforme a su licencia sin convertir automáticamente el resto de Apollo en código abierto.

## Consecuencias

- Publicar una parte de Apollo, adoptar open core o cambiar el modelo comercial requerirá un ADR posterior.
- Ninguna dependencia se aprueba únicamente porque su licencia general parezca compatible; se revisan versión, archivos, modificaciones y forma de enlace/distribución.
- El acceso al repositorio no equivale a una licencia de explotación, redistribución o sublicenciamiento.
- Contratos comerciales futuros deben definir uso, soporte, actualizaciones, alojamiento, exportación de datos y terminación sin llamar al producto un SaaS tradicional cuando se entregue como sistema personalizado.

## Alternativas consideradas

### Publicar Apollo bajo MIT o Apache-2.0

Rechazada para la etapa inicial porque no corresponde al modelo de gobierno y comercialización aprobado.

### Open core desde el inicio

Rechazada hasta que exista una frontera de producto estable y una razón comercial verificable.
