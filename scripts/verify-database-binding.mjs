import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, root } from './core/runtime.mjs';
import { createBindingCluster, provisionBinding } from './platform/database-binding-fixture.mjs';

assertCheckout(); assertCoreComposition();
const cluster = await createBindingCluster();
const definition = readFileSync(join(root, 'modules/Apollo/Platform/database/installation-binding.sql'), 'utf8');
try {
  const installations = ['a', 'b'].map(suffix => {
    const descriptor = { database_name: `binding_${suffix}`, operator_id: `operator-${suffix}`, installation_id: randomUUID() };
    return { ...descriptor, ...provisionBinding(cluster, descriptor) };
  });
  const projection = 'SELECT schema_version, operator_id, installation_id, database_name FROM apollo_platform.installation_binding;';
  const expected = installation => `1|${installation.operator_id}|${installation.installation_id}|${installation.database_name}`;
  for (const [index, own] of installations.entries()) {
    const other = installations[1 - index];
    const credentials = { user: own.role, password: own.password };
    // Positive controls: the exact role successfully connects and reads its binding.
    assert.equal(cluster.sql(own.database_name, 'SELECT 1;', credentials), '1');
    assert.equal(cluster.sql(own.database_name, projection, credentials), expected(own));
    cluster.sql(own.database_name, `CREATE TABLE public.synthetic_services (id integer PRIMARY KEY, value text NOT NULL);
      INSERT INTO public.synthetic_services VALUES (1, '${own.operator_id}');
      GRANT SELECT, INSERT ON public.synthetic_services TO ${own.role};`);
    assert.equal(cluster.sql(own.database_name, 'SELECT value FROM public.synthetic_services;', credentials), own.operator_id);
    cluster.sql(own.database_name, "INSERT INTO public.synthetic_services VALUES (2, 'synthetic-local-write');", credentials);
    assert.equal(cluster.sql(own.database_name, 'SELECT count(*) FROM public.synthetic_services;', credentials), '2');
    assert.throws(() => cluster.sql(other.database_name, 'SELECT 1;', credentials), /Synthetic database control failed/);
    for (const input of [
      "UPDATE apollo_platform.installation_binding SET operator_id = 'operator-foreign';",
      'DELETE FROM apollo_platform.installation_binding;',
      'TRUNCATE apollo_platform.installation_binding;',
      `INSERT INTO apollo_platform.installation_binding VALUES (true, 1, 'operator-foreign', '${randomUUID()}', '${own.database_name}');`,
      'ALTER TABLE apollo_platform.installation_binding DISABLE TRIGGER ALL;',
      'DROP TABLE apollo_platform.installation_binding;',
      'CREATE TABLE public.unauthorized (id integer);',
      'CREATE TABLE apollo_platform.unauthorized (id integer);',
      'CREATE SCHEMA unauthorized;',
      'CREATE DATABASE unauthorized;',
      'CREATE ROLE unauthorized;',
      'SET ROLE postgres;',
      'SELECT apollo_platform.reject_binding_change();',
    ]) assert.throws(() => cluster.sql(own.database_name, input, credentials), /Synthetic database control failed/);
    // Even accidental control-plane mutation cannot change, delete or truncate it.
    for (const input of ['UPDATE apollo_platform.installation_binding SET schema_version = 1;',
      'DELETE FROM apollo_platform.installation_binding;', 'TRUNCATE apollo_platform.installation_binding;',
      `INSERT INTO apollo_platform.installation_binding VALUES (true, 1, 'operator-foreign', '${randomUUID()}', '${own.database_name}');`]) {
      assert.throws(() => cluster.sql(own.database_name, input), /Synthetic database control failed/);
    }
    const variables = { database_name: own.database_name, operator_id: own.operator_id,
      installation_id: own.installation_id, runtime_role: own.role };
    assert.throws(() => cluster.sql(own.database_name, `BEGIN;\n${definition}\nCOMMIT;`, { variables }), /Synthetic database control failed/);
    assert.equal(cluster.sql(own.database_name, projection, credentials), expected(own));
  }
  // Wrong database metadata makes the whole provisioning transaction roll back.
  const unbound = { database_name: 'binding_unbound', operator_id: 'operator-unbound', installation_id: randomUUID() };
  const role = provisionBinding(cluster, unbound, { bind: false });
  assert.throws(() => cluster.sql(unbound.database_name, `BEGIN;\n${definition}\nCOMMIT;`, { variables: {
    database_name: installations[0].database_name, operator_id: unbound.operator_id,
    installation_id: unbound.installation_id, runtime_role: role.role,
  } }), /Synthetic database control failed/);
  assert.equal(cluster.sql(unbound.database_name, "SELECT count(*) FROM pg_namespace WHERE nspname = 'apollo_platform';"), '0');
  assert.throws(() => cluster.sql(installations[0].database_name, 'SELECT 1;', { user: role.role, password: role.password }),
    /Synthetic database control failed/);
  // Pre-existing direct CONNECT must not be silently adopted or revoked.
  const legacy = { database_name: 'binding_legacy', operator_id: 'operator-legacy', installation_id: randomUUID() };
  const legacyRole = provisionBinding(cluster, legacy, { bind: false });
  const foreign = installations[1];
  const foreignCredentials = { user: foreign.role, password: foreign.password };
  cluster.sql(legacy.database_name, `REVOKE CONNECT ON DATABASE ${legacy.database_name} FROM PUBLIC;`);
  cluster.sql(legacy.database_name, `GRANT CONNECT ON DATABASE ${legacy.database_name} TO ${foreign.role};`);
  assert.equal(cluster.sql(legacy.database_name, 'SELECT 1;', foreignCredentials), '1');
  const legacyVariables = { ...legacy, runtime_role: legacyRole.role };
  assert.throws(() => cluster.sql(legacy.database_name, `BEGIN;\n${definition}\nCOMMIT;`, { variables: legacyVariables }),
    /Synthetic database control failed/);
  assert.equal(cluster.sql(legacy.database_name, "SELECT count(*) FROM pg_namespace WHERE nspname = 'apollo_platform';"), '0');
  assert.equal(cluster.sql(legacy.database_name, 'SELECT 1;', foreignCredentials), '1');
  cluster.sql(legacy.database_name, `REVOKE CONNECT ON DATABASE ${legacy.database_name} FROM ${foreign.role};`);
  cluster.sql(legacy.database_name, `BEGIN;\n${definition}\nCOMMIT;`, { variables: legacyVariables });
  assert.equal(cluster.sql(legacy.database_name, projection, { user: legacyRole.role, password: legacyRole.password }), expected(legacy));
  assert.throws(() => cluster.sql(legacy.database_name, 'SELECT 1;', foreignCredentials), /Synthetic database control failed/);
  const tainted = { database_name: 'binding_tainted', operator_id: 'operator-tainted', installation_id: randomUUID() };
  const taintedRole = provisionBinding(cluster, tainted, { bind: false });
  const taintedCredentials = { user: taintedRole.role, password: taintedRole.password };
  cluster.sql(foreign.database_name, `GRANT CONNECT ON DATABASE ${foreign.database_name} TO ${taintedRole.role};
    GRANT USAGE ON SCHEMA apollo_platform TO ${taintedRole.role};
    GRANT SELECT ON apollo_platform.installation_binding TO ${taintedRole.role};`);
  assert.equal(cluster.sql(foreign.database_name, projection, taintedCredentials), expected(foreign));
  const taintedVariables = { ...tainted, runtime_role: taintedRole.role };
  assert.throws(() => cluster.sql(tainted.database_name, `BEGIN;\n${definition}\nCOMMIT;`, { variables: taintedVariables }),
    /Synthetic database control failed/);
  assert.equal(cluster.sql(tainted.database_name, "SELECT count(*) FROM pg_namespace WHERE nspname = 'apollo_platform';"), '0');
  assert.equal(cluster.sql(foreign.database_name, projection, taintedCredentials), expected(foreign));
  cluster.sql(foreign.database_name, `REVOKE CONNECT ON DATABASE ${foreign.database_name} FROM ${taintedRole.role};
    REVOKE SELECT ON apollo_platform.installation_binding FROM ${taintedRole.role};
    REVOKE USAGE ON SCHEMA apollo_platform FROM ${taintedRole.role};`);
  cluster.sql(tainted.database_name, `BEGIN;\n${definition}\nCOMMIT;`, { variables: taintedVariables });
  assert.equal(cluster.sql(tainted.database_name, projection, taintedCredentials), expected(tainted));
  assert.throws(() => cluster.sql(foreign.database_name, 'SELECT 1;', taintedCredentials), /Synthetic database control failed/);
  for (const own of installations) {
    assert.equal(cluster.sql(own.database_name, projection), expected(own));
    assert.equal(cluster.sql(own.database_name, 'SELECT count(*) FROM public.synthetic_services;'), '2');
  }
  assertCoreComposition();
  console.log('Apollo database binding verified');
} finally { cluster.close(); }
