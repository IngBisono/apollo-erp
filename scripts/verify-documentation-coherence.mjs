import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function load(relativePath) {
  return readFile(resolve(repositoryRoot, relativePath), 'utf8');
}

function requireText(content, expected, source) {
  if (!content.includes(expected)) {
    throw new Error(`${source} no contiene el texto requerido: ${expected}`);
  }
}

function rejectText(content, rejected, source) {
  if (content.includes(rejected)) {
    throw new Error(`${source} conserva texto obsoleto: ${rejected}`);
  }
}

const files = Object.fromEntries(
  await Promise.all(
    [
      'README.md',
      'tasks/plan.md',
      'tasks/todo.md',
      'docs/product/decision-questions.md',
      'docs/product/reservations-business-rules.md',
      'docs/product/operations-business-rules.md',
      'docs/product/finance-operating-model.md',
      'docs/decisions/0003-tenancy-strategy.md',
      'docs/decisions/0008-driver-pwa-first.md',
      'docs/decisions/0009-commercial-opportunity-quote-handoff.md',
      'docs/decisions/0011-internal-mvp-scope-and-sequencing.md',
      'docs/decisions/0012-finance-mvp-and-fiscal-boundary.md',
      'docs/decisions/0013-proprietary-commercial-licensing.md',
      'docs/decisions/0014-github-execution-tracking.md',
      'docs/decisions/0015-local-first-environments-and-production-transition.md',
      'docs/decisions/0016-initial-administration-audit-and-approvals.md',
      'docs/decisions/0021-personally-verified-mfa-recovery.md',
      'docs/project/github-tracking.md',
      'docs/development/session-authentication.md',
      'docs/development/identity-foundation.md',
      'docs/development/password-recovery.md',
      'docs/development/membership-administration.md',
      'docs/development/membership-queries.md',
      'docs/development/user-onboarding.md',
      'docs/development/security-event-queries.md',
      'docs/development/local-validation.md',
      'docs/decisions/0023-local-validation-without-hosted-ci.md',
      'docs/decisions/0025-hosted-ci-with-budget-controls.md',
    ].map(async (path) => [path, await load(path)]),
  ),
);

for (const adr of [
  'docs/decisions/0003-tenancy-strategy.md',
  'docs/decisions/0011-internal-mvp-scope-and-sequencing.md',
  'docs/decisions/0012-finance-mvp-and-fiscal-boundary.md',
  'docs/decisions/0013-proprietary-commercial-licensing.md',
  'docs/decisions/0014-github-execution-tracking.md',
  'docs/decisions/0015-local-first-environments-and-production-transition.md',
  'docs/decisions/0016-initial-administration-audit-and-approvals.md',
  'docs/decisions/0021-personally-verified-mfa-recovery.md',
  'docs/decisions/0025-hosted-ci-with-budget-controls.md',
]) {
  requireText(files[adr], 'Estado: Aceptado', adr);
}

requireText(files['docs/decisions/0023-local-validation-without-hosted-ci.md'],
  'Estado: Sustituido por [ADR-0025](0025-hosted-ci-with-budget-controls.md)', 'ADR-0023');
for (const source of ['README.md', 'tasks/plan.md', 'docs/development/local-validation.md']) {
  requireText(files[source], 'ADR-0025', source);
  requireText(files[source], 'ci-required', source);
  rejectText(files[source], 'GitHub Actions está desactivado', source);
}

requireText(files['README.md'], 'El MVP aprobado es el **back-office interno**', 'README.md');
requireText(files['README.md'], 'Apollo es propietario, privado', 'README.md');
requireText(files['tasks/plan.md'], '### Fase 7 — Portales, movilidad y venta directa posteriores al MVP', 'tasks/plan.md');
requireText(files['tasks/plan.md'], '### Fase 8 — Finanzas avanzadas y cumplimiento fiscal', 'tasks/plan.md');
requireText(files['tasks/plan.md'], '| Administrador general | acceso transversal a todas las áreas', 'tasks/plan.md');
requireText(files['tasks/plan.md'], 'excepción explícita y auditable de `tarifa pendiente`', 'tasks/plan.md');
requireText(files['tasks/plan.md'], 'ADR-0015 registra esta estrategia local-first', 'tasks/plan.md');
requireText(files['tasks/todo.md'], '### APOLLO-092 — Portal B2B de agencias', 'tasks/todo.md');
requireText(files['docs/product/decision-questions.md'], 'No queda una decisión P0 abierta.', 'decision-questions.md');
requireText(files['docs/product/decision-questions.md'], '| ADR-0016 |', 'decision-questions.md');
requireText(files['docs/product/decision-questions.md'], '| ADR-0015 y `docs/development/local-environment.md` |', 'decision-questions.md');
requireText(files['docs/product/reservations-business-rules.md'], 'marcada como `tarifa pendiente`', 'reservations-business-rules.md');
requireText(files['docs/product/reservations-business-rules.md'], 'No muestra precio, importe, tarifa', 'reservations-business-rules.md');
requireText(files['docs/product/operations-business-rules.md'], 'posterior al MVP interno', 'operations-business-rules.md');
requireText(files['docs/product/finance-operating-model.md'], 'Diferido: e-CF real', 'finance-operating-model.md');
requireText(files['docs/product/finance-operating-model.md'], 'La proforma no forma parte del flujo del MVP.', 'finance-operating-model.md');
requireText(files['docs/product/finance-operating-model.md'], '**No-show:** es facturable por defecto', 'finance-operating-model.md');
requireText(files['docs/project/github-tracking.md'], 'GitHub Issues: estado operativo diario', 'github-tracking.md');
requireText(files['docs/project/github-tracking.md'], 'consulta la API de GitHub', 'github-tracking.md');
requireText(files['docs/decisions/0009-commercial-opportunity-quote-handoff.md'], 'excepción operativa de Reservaciones', 'ADR-0009');
requireText(files['docs/decisions/0015-local-first-environments-and-production-transition.md'], 'Supabase es una opción futura de PostgreSQL administrado', 'ADR-0015');
requireText(files['docs/decisions/0016-initial-administration-audit-and-approvals.md'], 'Consulta y Auditoría son capacidades integradas en el Administrador general', 'ADR-0016');
requireText(files['tasks/plan.md'], 'ADR-0021 aprueba la recuperación', 'tasks/plan.md');
for (const expected of ['Implementación: pendiente', 'verifica personalmente la identidad fuera del ERP',
  'Ningún perfil puede entrar solo con contraseña', 'No cambia perfiles, paquetes, alcances ni permisos',
  'autorización aleatoria de un solo uso', 'caducidad de diez minutos',
  'Conocer la contraseña no basta', 'usuario, operador, revisión de recuperación',
  'MVP dedicado rechaza la recuperación', 'en un operador distinto', 'también en el rescate local',
  'procedimiento local', 'expone por HTTP ni se habilita recuperación automática por correo']) {
  requireText(files['docs/decisions/0021-personally-verified-mfa-recovery.md'], expected, 'ADR-0021');
}

rejectText(files['docs/decisions/0003-tenancy-strategy.md'], 'Estado: Propuesto', 'ADR-0003');
rejectText(files['tasks/plan.md'], 'La decisión definitiva depende', 'tasks/plan.md');
rejectText(files['tasks/plan.md'], '### Corte 6: ejecución desde la PWA', 'tasks/plan.md');
rejectText(files['tasks/plan.md'], '| Dirección/Auditoría |', 'tasks/plan.md');
rejectText(files['tasks/todo.md'], '## Fase 7 — B2C', 'tasks/todo.md');

const sessionDoc = files['docs/development/session-authentication.md'];
for (const expected of ['No completa APOLLO-020', 'mfa_enrollment_required', 'X-CSRF-TOKEN',
  'APOLLO_FRONTEND_ORIGIN', 'No se activa «recordarme»', 'POST /session/mfa/enroll', 'POST /session/mfa/confirm',
  'cifrado en la sesión del servidor', 'mfa_enrolled',
  'node scripts/verify-session-auth.mjs integration', 'No es un entrypoint de producción']) {
  requireText(sessionDoc, expected, 'session-authentication.md');
}
requireText(files['docs/development/identity-foundation.md'], '(session-authentication.md)', 'identity-foundation.md');
requireText(files['docs/development/local-validation.md'], 'node scripts/verify-session-auth.mjs integration', 'local-validation.md');
rejectText(files['docs/development/identity-foundation.md'], 'no prueban todavía la captura de credenciales', 'identity-foundation.md');
for (const expected of ['No completa APOLLO-020', 'POST /session/password/request', 'POST /session/password/reset',
  'password_reset_tokens', 'QUEUE_CONNECTION=database', 'MFA y membresías no se modifican',
  '## Pantalla de recuperación', 'limpia fragmento, query e historial',
  '422/reset_invalid', 'no ofrece repetir el reset', '@example.invalid']) {
  requireText(files['docs/development/password-recovery.md'], expected, 'password-recovery.md');
}
rejectText(files['docs/development/password-recovery.md'], 'No existe aún esa pantalla', 'password-recovery.md');
for (const source of ['tasks/todo.md', 'docs/development/session-authentication.md']) {
  requireText(files[source], 'PR #98/#101/#103', source);
  requireText(files[source], 'aceptación integral', source);
}
for (const rejected of ['UI, soporte temporal y recuperación de todos los factores requieren sus siguientes entregas',
  'No completa alta/administración/enrolamiento/recuperación UI']) {
  rejectText(files['tasks/todo.md'], rejected, 'tasks/todo.md');
}
for (const rejected of ['La futura interfaz lo mostrará', 'Completar la interfaz de enrolamiento',
  'completar las interfaces de administración, alta, enrolamiento y recuperación pendientes']) {
  rejectText(sessionDoc, rejected, 'session-authentication.md');
}

for (const expected of ['No completa APOLLO-020', 'reservation-payments:v1', 'expected_revision',
  'operation_id', 'POST /memberships', 'PATCH /memberships/{id}', 'soporte técnico temporal',
  'Ningún administrador puede modificar sus propias membresías']) {
  requireText(files['docs/development/membership-administration.md'], expected, 'membership-administration.md');
}
requireText(files['docs/development/password-recovery.md'], 'integrado mediante PR #76', 'password-recovery.md');
requireText(files['docs/development/membership-administration.md'], 'integrada mediante PR #77', 'membership-administration.md');
for (const expected of ['No completa APOLLO-020', 'GET /memberships?page=1', 'GET /memberships/{id}/history?page=1',
  'ambos', '25', 'no un error', 'queries-http.mjs', 'soporte temporal']) {
  requireText(files['docs/development/membership-queries.md'], expected, 'membership-queries.md');
}

for (const expected of ['No completa APOLLO-020', 'APOLLO_IDENTITY_BOOTSTRAP=true', '--no-interaction',
  'operation_id', 'Partner', 'una sola conexión/transacción', 'POST /api/apollo/v1/identity/users/invite',
  'onboarding-http.mjs', 'identity_conflict', 'MFA obligatorio',
  'recuperación de todos los factores', 'PR #79']) {
  requireText(files['docs/development/user-onboarding.md'], expected, 'user-onboarding.md');
}

for (const expected of ['No completa APOLLO-020', 'audit.view', 'alcance de todo el operador',
  'GET /api/apollo/v1/identity/security-events?page=1', '25 por página', 'sin total global',
  'security-events-http.mjs', 'recuperación de todos los factores', 'APOLLO-025']) {
  requireText(files['docs/development/security-event-queries.md'], expected, 'security-event-queries.md');
}

console.log('Apollo documentation coherence verified');
