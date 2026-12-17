# Spike S1: Keycloak con Laravel y AureusERP — APOLLO-026

Fecha: 2026-12-16. Referencias: `#182`, [traspaso](../project/claude-code-handoff.md), [ADR-0029 §1](../decisions/0029-sustituir-codigo-a-medida-por-servicios-de-terceros.md), [ADR-0030](../decisions/0030-mvp-en-dos-tramos-y-gobernanza-ligera.md) y [ADR-0021](../decisions/0021-personally-verified-mfa-recovery.md).

## Decisión tomada (2026-12-17)

**Aplazar Keycloak y conservar `modules/Apollo/Identity` durante el Tramo 1 (decisión del propietario del 2026-12-17, alineada con este spike).** Lo pendiente de Identidad permanece detenido hasta nueva orden del propietario.

Razón principal: `modules/Apollo/Identity` (86 archivos, 4.125 líneas) y sus pantallas de backoffice (35 archivos, 4.510 líneas) ya están integrados y probados en PostgreSQL y navegador sin brechas funcionales en #9, con **0 MiB** adicionales de RAM ni parches JVM propios. Aunque el spike demuestra que Keycloak `26.8.3` funciona limpiamente por OIDC + PKCE conservando intacta la autorización por membresías de Apollo, introduce un consumo medido de **567–728,5 MiB de RAM** (con límite de 1 GiB) y **~928 MB de disco** por operador, obliga a mantener parches de Keycloak/Quarkus y respaldo de realm, **no revoca sesiones Apollo al deshabilitar un usuario en Keycloak si no se invoca explícitamente `/logout`**, debilita las garantías de verificación personal de ADR-0021 si se habilita autoservicio estándar y añade 3–4 PR de migración antes de construir el flujo turístico del Tramo 1 (`#15 → #16 → #17`).

Condiciones para reabrirla: cuando se incorpore Krayin (spike S3, `#184`) como aplicación separada que requiera SSO real con Apollo, o cuando se abran portales externos (B2B/B2C) posteriores al MVP; en cualquiera de esos casos se retomará el patrón validado en esta nota.

---

## Qué se probó y resultados reales

Entorno desechable ejecutado en local contra **Keycloak `26.8.3`** (última versión estable verificada el 2026-12-16 en `https://www.keycloak.org/downloads` y `github.com/keycloak/keycloak/releases/tag/26.8.3`, publicada el 2026-12-15), imagen fijada por digest `quay.io/keycloak/keycloak@sha256:d4b6ba7b426d96b94d4b47d631d6eaa435c86a4857785491522aec92c51bc222`, y **PostgreSQL 16** (`postgres@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811`) en contenedores aislados `apollo-s1-*` con puertos solo en `127.0.0.1` y contraseñas efímeras. AureusERP (`apps/core` en `070cacc4`) no se modificó.

| Prueba | Resultado observado |
| --- | --- |
| 1. Arranque Keycloak 26.8.3 + PostgreSQL 16 compartido | **PASS.** Dos bases aisladas (`apollo_spike` con rol `apollo_app` y `keycloak_spike` con rol `keycloak_app`). Realm `apollo-local`, flujo `apollo-browser` con LoA 1/LoA 2 y usuarios sintéticos (`admin-sintetico`, `finanzas-sintetico`, `reservas-sintetico`, `no-enlazado`). |
| 2. OIDC Authorization Code + PKCE `S256` (cliente confidencial `apollo-backoffice`) y enlace por `sub` | **PASS.** El callback verifica firma RS256 contra JWKS (`firebase/php-jwt@v7.3.1`), `iss`, `aud`, `nonce` y enlaza por `(issuer, sub)` en tabla dedicada `apollo_identity_oidc_links` hacia `users.id` sin tocar `apps/core`. Tras cambiar el correo en Keycloak (`reservas-cambiado@alcega.invalid`), el mismo `sub` siguió autenticando al usuario canónico `id=3` (`200`). Un usuario no enlazado (`no-enlazado`) con el mismo correo que el usuario canónico fue rechazado (`403`). |
| 3. Autorización Apollo tras login OIDC | **PASS.** Para `reservations` (sin MFA obligatorio), las rutas sin modificar de `IdentityController` devolvieron `200` en `/api/apollo/v1/identity/areas/reservations` y `403 access_denied` en `/areas/finance`. Para `administrator` y `finance` (con `app_authentication_secret = null` en Aureus), la ruta OIDC adaptada devolvió `200` en su área autorizada y `403`/`404` en las denegadas; la ruta sin modificar de `RequireApolloSession` devolvió `401` porque `SessionAuthentication::valid()` línea 136 exige `app_authentication_secret` local no nulo. |
| 4. MFA TOTP condicional para administrador y finanzas (`acr`) | **PASS.** Flujo `apollo-browser` con `conditional-user-role` (`apollo-mfa-required`) y `conditional-level-of-authentication`: `reservations` obtuvo `acr = urn:apollo:loa:1fa` sin TOTP; `admin` y `finance` completaron inscripción y segundo login con TOTP obteniendo `acr = urn:apollo:loa:2fa` (`amr` viene vacío por defecto en Keycloak 26.8.3). Prueba negativa: al retirar temporalmente el rol `apollo-mfa-required` a `finance`, Keycloak emitió `acr = urn:apollo:loa:1fa` y Apollo rechazó el callback con `403 mfa_required`. |
| 5a. Revocación por Back-Channel Logout | **PASS con requisito CSRF.** `POST /api/apollo/v1/oidc/backchannel-logout` fuera del middleware `web` (sin CSRF, validando el `logout_token` JWT por JWKS, `events`, ausencia de `nonce`, `sid`/`sub`) revocó sesiones activas en PostgreSQL al invocar `/users/{id}/logout`: `finance` pasó a `401` en **2.792,3 ms** y `admin` en **2.148,9 ms** (medición cliente completa incluyendo la llamada Admin API y 3/2 POST de Keycloak). Con el middleware `web` de Laravel activo, Laravel rechazaba el POST de Keycloak. |
| 5b. Desactivar usuario en Keycloak (`enabled=false`) | **ATENCIÓN.** Poner `enabled=false` en Keycloak **no** dispara Back-Channel Logout ni invalida la sesión existente en Apollo (`200` tras 500 ms). Solo se cortó el acceso al invocar además `/users/{id}/logout` (`401` en 2.148,9 ms) o al marcar `users.is_active=false` en Aureus (`401` inmediato en 643,7 ms). |
| 5c. Keycloak caído (`docker stop apollo-s1-keycloak`) | **PASS.** Sesiones ya autenticadas en Apollo siguieron operando (`200` en `/oidc/areas/reservations` y `/identity/areas/reservations`) gracias a la validación local de sesión y JWKS cacheado; un login nuevo falló de forma controlada (`ECONNREFUSED` en redirección del navegador y `503 service_unavailable` en `/oidc/callback` al no poder intercambiar el `code`). |

**Qué no se probó:** UI real con Playwright sobre las pantallas React/Keycloak, flujo SMTP real de recuperación de contraseña de Keycloak, prueba de carga concurrente, restauración completa de un volumen `pg_dump` en contenedor limpio (solo se ejecutó `partial-export` por Admin API, 62.254 bytes) ni integración con Krayin (corresponde a S3).

---

## Inventario de `modules/Apollo/Identity` y pantallas

Estado medido del código existente: `modules/Apollo/Identity` suma **86 archivos / 4.125 líneas**; `apps/backoffice/src/features/identity` suma **35 archivos / 4.510 líneas**; `apps/backoffice/src/api` suma **18 archivos / 3.614 líneas**. Si se adoptara Keycloak, el desglose sería:

| Área / archivos | Decisión si se adopta Keycloak | Motivo |
| --- | --- | --- |
| `Domain/`: `Capability`, `WorkProfile`, `AdditionalPackage`, `Membership`, `Authorization`, `ResourceScope`, `AccessDenied`, `MembershipChange`, `MembershipConflict`, `UserInvitation` | **Conservar** | Modelo de autorización contextual y segregación financiera de Apollo; Keycloak solo autentica identidad. |
| `Domain/`: `EnrollmentRejected`, `MfaRecoveryAuthorization`, `MfaRecoveryChallenge`, `MfaRecoveryGrant`, `MfaRecoveryState`, `OwnerMfaRecoveryActor` | **Eliminar** | Inscripción TOTP y recuperación MFA pasan a Keycloak (previa enmienda de ADR-0021). |
| `Application/`: `IdentityAccess`, `IdentityDirectory`, `MembershipAdministration*`, `MembershipQueries*`, `SecurityEventQueries*` | **Conservar** | Evaluación y auditoría de membresías; añadir hook opcional de revocación OIDC al desactivar membresías. |
| `Application/`: `UserOnboarding*`, `RevokeRestoredAccess`, `RestoredAccessStore` | **Adaptar** | Alta/invitación enlaza `(issuer, sub)` en vez de emitir enlace de contraseña local; post-restauración revoca sesiones OIDC. |
| `Application/`: `MfaRecovery*` (10 archivos) y `OwnerMfaRecovery*` (3 archivos) | **Eliminar** | Sustituidos por gestión de credenciales en Keycloak y rescate de consola Keycloak/DB. |
| `Infrastructure/`: `AureusIdentityDirectory`, `MembershipRecord`, `PostgresMembership*`, `PostgresSecurityEventQueryStore` | **Conservar** | Persistencia de membresías y eventos de seguridad en PostgreSQL. |
| `Infrastructure/`: `SessionAuthentication.php`, `PostgresUserOnboardingStore.php`, `PostgresRestoredAccessStore.php` | **Adaptar** | En `SessionAuthentication::valid()` (línea 136) y `fingerprint()` dejar de exigir `users.app_authentication_secret` y contraseña local; validar `oidc_sub`/`acr` y revocaciones OIDC. |
| `Infrastructure/`: `MfaEnrollment`, `MfaRecoveryEnrollment`, `PasswordRecovery`, `PasswordRecoveryMail`, `CanonicalMfaRecovery*` (4), `LocalOwnerMfaRecoveryAuthority`, `PostgresMfaRecoveryStore`, `PostgresOwnerMfaRecoveryStore` | **Eliminar** | Reemplazados por el cliente OIDC y la configuración SMTP/OTP de Keycloak. |
| `Interfaces/` y `Console/`: `IdentityController`, `MembershipAdministrationController`, `MembershipQueriesController`, `SecurityEventQueriesController`, `SessionBoundary` | **Conservar** | Contratos protegidos de áreas, membresías y cabecera de seguridad. |
| `Interfaces/`, `Console/` y provider: `SessionController`, `RequireApolloSession`, `UserOnboardingController`, `BootstrapAdministratorCommand`, `IdentityServiceProvider`, `config/identity.php` | **Adaptar** | Nuevos endpoints `/oidc/login`, `/oidc/callback`, `/oidc/backchannel-logout` (sin CSRF) y soporte de enlace `sub`. |
| `Interfaces/` y `apps/apollo/`: `MfaEnrollmentController`, `MfaRecoveryAdministrationController`, `MfaRecoveryEnrollmentController`, `PasswordRecoveryController`, `owner-recovery.php`, `identity-maintenance.php` | **Eliminar** | Rutas de formularios locales y cron de limpieza de desafíos MFA. |
| `database/migrations/`: 6 migraciones de membresías/eventos/soporte | **Conservar** (+ nuevas tablas `apollo_identity_oidc_*`) | Mantiene historial de concesiones y auditoría. |
| `database/migrations/`: 5 migraciones `mfa_recovery_*` (`2026_10_11` a `2026_10_23`) | **Eliminar** (en migración posterior) | Tablas sin uso tras retirar recuperación MFA propia. |
| Pantallas `features/identity/`: `MembershipContextAccess`, `AdministrationWorkspace`/`Queries`/`Editor`/`ChangeForm`, `SupportAccess`/`Administration`/`Editor`/`ChangeForm`, `AdministrativeRecords` | **Conservar** | Selector de membresía activa, administración de perfiles/sucursales y soporte técnico temporal. |
| Pantallas `features/identity/`: `AccessWorkspace`, `SessionAccess` y hooks/APIs `use-session-access`, `session-api` | **Adaptar** | Reemplazar formulario correo/contraseña/código por botón de redirección OIDC y cierre de sesión federado. |
| Pantallas `features/identity/`: `MfaEnrollment*`, `MfaChallengeForm`, `MfaCredentialsForm`, `PasswordRecovery*`, `MfaRecovery*` (17 archivos + sus API/responses) | **Eliminar** | Keycloak sirve login, TOTP enrollment/challenge y recuperación de contraseña. |

---

## Comparativa funcional: Keycloak frente a lo actual

| Capacidad | Implementación actual (`modules/Apollo/Identity`) | Con Keycloak `26.8.3` |
| --- | --- | --- |
| **MFA TOTP** | Propio sobre `Filament\AppAuthentication` + lock de caché compartida; obligatorio en `administrator`, `finance` y `technical-support`. | Flujo `apollo-browser` con rol `apollo-mfa-required` y LoA `acr = urn:apollo:loa:2fa`. Si se desincroniza el rol en Keycloak, Apollo debe rechazar en callback si falta `acr` (`403 mfa_required`). |
| **Recuperación de contraseña** | `PasswordRecovery` transaccional con Timebox (300 ms), bloqueo por correo, correo en cola DB y validación SMTP TLS estricta; no toca MFA ni sesiones previas sin rehash. | Autoservicio estándar en Keycloak vía SMTP del realm. Requiere configurar plantilla/TLS SMTP en Keycloak y cuidar que el correo no debilite las reglas de recuperación. |
| **Rescate del propietario (ADR-0021)** | Autorización personal de un uso (10 min) tras verificación presencial fuera del ERP, con rechazo si el usuario pertenece a otro operador y ejecutor OS aislado (`LocalOwnerPolicy`). | No existe verificación personal fuera del ERP ni bloqueo por pertenencia multioperador nativo: un administrador Keycloak puede borrar credenciales OTP o usar `kc.sh bootstrap-admin` en host si cae el único admin. Adoptarlo exige enmendar ADR-0021 o implementar un SPI Java propio. |
| **Sesiones y revocación** | Sesión Laravel DB (8 h TTL), `fingerprint` HMAC ligado a hash de contraseña, secreto MFA y época de recuperación; `users.is_active=false` y `revoke-others` cortan al instante. | Sesión doble (Keycloak + Laravel DB). Back-Channel Logout corta en ~2–3 s ante `/logout`, **pero desactivar usuario (`enabled=false`) en Keycloak no revoca la sesión Apollo** si no se llama explícitamente a `/logout` o se desactiva también `users.is_active` en Aureus. |

---

## Recursos medidos e impacto en el VPS

Mediciones reales con `docker stats --no-stream`, `docker system df -v` y `pg_database_size` sobre PostgreSQL 16 compartido (`apollo-s1-postgres` limitado a 512 MiB, `apollo-s1-keycloak` limitado a 1 GiB):

| Recurso | Medición en arranque / vacío | Medición en caliente (tras pruebas) | Límite configurado |
| --- | --- | --- | --- |
| **RAM `apollo-s1-keycloak`** | 632,6 MiB (61,78 %) | Pico 728,5 MiB (71,14 %); reposo posterior 567,0 MiB (55,37 %) | 1 GiB |
| **RAM `apollo-s1-postgres`** | 81,91 MiB (16,00 %) | 93,29–102,6 MiB (18,22–20,03 %) | 512 MiB |
| **Disco imagen Keycloak** | 750,7 MB (`quay.io/keycloak/keycloak:26.8.3`) | +177 MB capa escritura Quarkus (`927,7 MB` total contenedor) | — |
| **Base PostgreSQL `keycloak_spike`** | 13 MB (esquema Liquibase inicial) | 15 MB (realm, roles, 4 usuarios, sesiones) | Comparte instancia PG 16 |
| **Base PostgreSQL `apollo_spike`** | 7.433 kB | 14 MB | Comparte instancia PG 16 |
| **Volumen `apollo-s1-pgdata`** | — | 121 MB totales | — |

**PostgreSQL compartido:** Sí es viable técnicamente compartir un único servidor PostgreSQL 16 por VPS usando bases y roles separados (`keycloak_spike`/`keycloak_app` frente a `apollo_spike`/`apollo_app`), ahorrando ~80–100 MiB frente a ejecutar un segundo clúster PostgreSQL. Sin embargo, para Alcega Travel (<10 empleados), sumar **~600–730 MiB de RAM** exclusivos de Keycloak impide operar con holgura en un VPS pequeño de 2 GB RAM (junto con PostgreSQL, PHP-FPM, workers de cola, Nginx y Redis/caché), empujando el mínimo seguro a **4 GB RAM**.

---

## Coste de parches, actualizaciones y respaldo del realm

- **Parches y actualización:** Cada aviso CVE de Keycloak (frecuencia mensual/trimestral en la rama `26.x`) exige: (1) verificar notas de versión y cambios de esquema Liquibase, (2) fijar el nuevo digest de `quay.io/keycloak/keycloak`, (3) ejecutar respaldo previo de `keycloak_spike` y realm, (4) recrear el contenedor ejecutando la migración automática de Liquibase y la re-aumentación Quarkus (que consumió ~18,6 s en arranque frío), y (5) probar login + TOTP + back-channel logout en staging antes de producción. En una arquitectura de un contenedor por operador (ADR-0003), este coste se multiplica por cada VPS salvo automatización con Ansible/CI de despliegue.
- **Respaldo del realm:** Exportación lógica con `kc.sh export` o Admin API `POST /admin/realms/{realm}/partial-export` (62.254 bytes en el realm de prueba; **no incluye contraseñas ni secretos OTP**). Para respaldo recuperable completo de usuarios, hashes y secretos TOTP es obligatorio incluir la base `keycloak_spike` dentro de `pg_dump` / `pgBackRest` / `restic` cifrado hacia R2 (ADR-0029 §2) con clave fuera del VPS.

---

## Librería cliente, licencias y efecto en el SBOM

Se compararon tres opciones PHP vía Packagist:

| Paquete | Versión | Licencia | Nuevas dependencias transitivas | Evaluación |
| --- | --- | --- | --- | --- |
| **`firebase/php-jwt` + `Http`/`Guzzle` ya existente** | `v7.3.1` | **BSD-3-Clause** | **0** (`php: ^8.0`; `guzzlehttp/guzzle@7.17.4` MIT ya está en lock) | **Elegida.** Valida JWKS/RS256 de `id_token` y `logout_token` con mínimo código propio (~150 líneas). |
| `jumbojett/openid-connect-php` | `v1.0.2` | Apache-2.0 | `phpseclib/phpseclib` (`^3.0.7`) y usa `ext-curl` directo | Añade `phpseclib` y evita el cliente HTTP testable de Laravel. |
| `socialiteproviders/keycloak` | `5.3.0` | MIT | `socialiteproviders/manager`, `laravel/socialite@v5.33.0`, `league/oauth1-client`, `phpseclib@^4.0`, `firebase/php-jwt` | Es OAuth2: por defecto no valida `acr`/`nonce` del ID Token ni soporta Back-Channel Logout, y añade 5+ paquetes al lock. |

**Cambios en SBOM e inventario legal:** Con `firebase/php-jwt@v7.3.1` (BSD-3-Clause, licencia permitida sin copyleft), el cambio en `docs/licensing/inventory.json`, `docs/licensing/apollo-m0-sbom.cdx.json` y `THIRD_PARTY_NOTICES.md` sería **un único componente adicional** en Composer (el servidor Keycloak corre como proceso externo independiente bajo Apache-2.0).

---

## Plan de migración en PR pequeñas y rollback (si Javier decide adoptarlo)

1. **PR 1 — Dependencia y tablas OIDC:** Añadir `firebase/php-jwt` vía composición aprobada, actualizar inventario legal/SBOM y crear migraciones `apollo_identity_oidc_links`, `apollo_identity_oidc_sessions` y `apollo_identity_oidc_revocations`. *Rollback:* revertir PR y `migrate:rollback`.
2. **PR 2 — Cliente OIDC y Back-Channel Logout en backend:** Añadir rutas `/oidc/login`, `/oidc/callback` y `/oidc/backchannel-logout` (exenta de CSRF) y adaptar `SessionAuthentication::valid()` para aceptar prueba `acr` cuando la sesión sea OIDC, manteniendo el login clásico detrás de feature flag (`APOLLO_OIDC_ENABLED=false`). *Rollback:* poner `APOLLO_OIDC_ENABLED=false` en entorno; las sesiones clásicas siguen operativas sin migración de datos.
3. **PR 3 — Enlace de usuarios existentes e infraestructura Keycloak:** Script/comando idempotente de provisión de usuarios en Keycloak y registro de `(issuer, sub)` en `apollo_identity_oidc_links`; configurar `apollo-browser` LoA 2 y envío automático de `/users/{id}/logout` cuando Apollo desactive un usuario o revoque membresías. *Rollback:* desactivar redirección OIDC y reactivar `PasswordRecovery`/`MfaEnrollment` locales.
4. **PR 4 — Retiro de pantallas y código legado + enmienda ADR-0021:** Solo tras verificar E2E en staging y aceptación del propietario, retirar controladores/rutas/pantallas de login, TOTP y recuperación propios y documentar la enmienda de ADR-0021. *Rollback:* restaurar commit previo o mantener `APOLLO_OIDC_ENABLED=false` antes de esta PR.

---

## Fragmentos mínimos de reproducción (referencia desechable)

```php
// 1. Enlace estricto por (issuer, sub) sin modificar apps/core ni hacer match por email:
$link = DB::table('apollo_identity_oidc_links')
    ->where('issuer', $issuer)
    ->where('subject', $claims->sub)
    ->first();
// Si $link === null -> 403 unlinked_identity (incluso si $claims->email coincide con users.email).
```

```php
// 2. Comprobación de MFA exigido por membresía usando el claim acr verificado del id_token:
$mfaVerified = ($claims->acr ?? null) === 'urn:apollo:loa:2fa';
$requiresMfa = array_any($memberships, fn ($m): bool => $m->requiresMfa());
if ($requiresMfa && ! $mfaVerified) {
    return response()->json(['error' => ['code' => 'mfa_required']], 403);
}
```

```php
// 3. Back-channel logout (ruta POST sin middleware 'web'/CSRF; validada por JWKS):
$claims = JWT::decode($logoutToken, JWK::parseKeySet($jwks));
// Validar iss, aud, events['http://schemas.openid.net/event/backchannel-logout'], !isset($claims->nonce).
// Borrar filas de `sessions` vía `apollo_identity_oidc_sessions` y registrar en `apollo_identity_oidc_revocations`.
```
