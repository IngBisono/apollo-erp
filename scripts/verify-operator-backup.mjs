import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root, run } from './core/runtime.mjs';
import { createBackupControl } from './platform/backup/control.mjs';
import { activateRestoredOperator, backupOperator, restoreOperator } from './platform/backup/operator.mjs';
import { runDeploymentMigrations } from './platform/lifecycle/migrations.mjs';
import { verifyRelease } from './platform/lifecycle/release.mjs';
import { prepareDeployment, runDeploymentCommand } from './platform/runtime-launcher.mjs';
import { i21Fixture } from '../tests/platform/backup/postgres-fixture.mjs';
import { runIdentityFixture } from '../tests/platform/lifecycle/identity.mjs';
import { checkActivatedAccess, loopbackOrigin, seedAccess } from '../tests/platform/backup/activation-http.mjs';
import { launchDeploymentHttp } from './platform/lifecycle/http.mjs';
import { launchDeploymentWorker } from './platform/lifecycle/worker.mjs';
import { smtpSink } from '../tests/identity/smtp-sink.mjs';

// Real disposable clusters only. Never accept database coordinates from a caller.
verifyRelease(run('git', ['rev-parse', 'HEAD'], { cwd: root })); assertCheckout(); assertCoreComposition();
const parent = realpathSync(tmpdir()); const owned = mkdtempSync(join(parent, 'apollo-i21-backup-recovery-'));
const key = randomBytes(32); let source; let target; let driftTarget; let boundTarget; let mail; let stage = 'provision'; let failure;
const hash = value => createHash('sha256').update(value).digest('hex');
const empty = f => f.sql("SELECT count(*) FROM pg_namespace WHERE nspname='apollo_platform'") === '0';
const runtimeOffline = f => assert.equal(f.sql("SELECT rolcanlogin FROM pg_roles WHERE rolname='i21_runtime'"), 'f');
const snapshot = f => {
  const tables = f.sql("SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','apollo_platform') AND c.relkind IN ('r','p') AND c.relname <> 'restore_activations' ORDER BY 1").split(/\r?\n/);
  return tables.map(table => [table, hash(f.sql(`SELECT coalesce(jsonb_agg(value ORDER BY value::text),'[]'::jsonb)::text FROM (SELECT to_jsonb(t) AS value FROM ${table} t) q`))]);
};
function canonical(f, action, input) {
  const { environment } = prepareDeployment(f.descriptorFile);
  const result = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
    join(root, 'tests/platform/backup/canonical-data.php'), action], {
    cwd: root, env: environment, windowsHide: true, timeout: 45000, maxBuffer: 8192, encoding: 'utf8', input,
  });
  assert.ok(!result.error && result.status === 0 && result.signal === null && result.stderr === '', 'Canonical encrypted backup fixture failed');
  if (action === 'seed') return JSON.parse(result.stdout);
  if (action === 'code') {
    assert.match(result.stdout, /^[0-9]{6}\n$/);
    return result.stdout.trim();
  }
  assert.equal(result.stdout, 'Apollo canonical backup data verified\n');
}
function control(f) { return createBackupControl({ descriptorFile: f.descriptorFile, controlFile: f.controlFile, container: f.container }); }
function pristine(f) {
  assert.ok(empty(f)); runtimeOffline(f);
  for (const part of ['private', 'public']) assert.deepEqual(readdirSync(join(f.runtime, 'storage/app', part)), []);
}
try {
  for (const name of ['source', 'target']) mkdirSync(join(owned, name));
  source = await i21Fixture(join(owned, 'source'));
  target = await i21Fixture(join(owned, 'target'));
  mail = await smtpSink();
  const trusted_origin = await loopbackOrigin();
  writeFileSync(source.descriptorFile, JSON.stringify({ ...source.descriptor, trusted_origin }));
  appendFileSync(join(source.runtime, 'environment/.env.apollo'), `APOLLO_LOCAL_SMTP_PORT=${mail.port}\n`);
  stage = 'migrate-canonical';
  runDeploymentMigrations(source.descriptorFile, source.controlFile);
  await runIdentityFixture(source.descriptorFile, 'canonical-user.php');
  stage = 'seed-canonical';
  const seed = canonical(source, 'seed');
  source.sql("INSERT INTO apollo_catalog_zones (operator_id,id,code,name,active,revision) VALUES ('operator-i21','10000000-0000-4000-a000-000000000001','SYNTHETIC','Synthetic zone',true,1);" +
    "INSERT INTO apollo_catalog_places (operator_id,id,type,name,aliases,active,revision) VALUES ('operator-i21','10000000-0000-4000-a000-000000000002','lodging','Synthetic place','[]',true,1);" +
    "INSERT INTO apollo_catalog_place_zones (operator_id,place_id,zone_id,starts_on) VALUES ('operator-i21','10000000-0000-4000-a000-000000000002','10000000-0000-4000-a000-000000000001','2026-01-01');" +
    "INSERT INTO apollo_catalog_changes (operator_id,operation_id,actor_user_id,actor_membership_id,entity,entity_id,fingerprint,after,occurred_at) " +
    "SELECT z.operator_id,z.id,1,'10000000-0000-4000-a000-000000000003','zones',z.id,repeat('a',64),to_jsonb(z) - 'operator_id' - 'normalized_name',now() FROM apollo_catalog_zones z;");
  source.sql("INSERT INTO apollo_catalog_places (operator_id,id,type,name,aliases,active,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000004','seaport','Synthetic transfer port','[]',true,1);" +
    "INSERT INTO apollo_rates_transfers (operator_id,id,origin_id,zone_id,mode,vehicle,max_passengers,charge_unit,currency,amount,child_amount,infant_amount,starts_on,active,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000005','10000000-0000-4000-a000-000000000004'," +
    "'10000000-0000-4000-a000-000000000001','private','Synthetic van',4,'service','USD',0.10,null,null,'2031-01-01',true,1)," +
    "('operator-i21','10000000-0000-4000-a000-000000000016','10000000-0000-4000-a000-000000000004'," +
    "'10000000-0000-4000-a000-000000000001','shared','Synthetic bus',40,'person','USD',20.00,10.00,0.00,'2031-01-01',true,1);" +
    "INSERT INTO apollo_rates_transfer_changes (operator_id,operation_id,entity_id,actor_user_id,actor_membership_id,fingerprint,after,occurred_at) " +
    "SELECT r.operator_id,r.id,r.id,1,'10000000-0000-4000-a000-000000000003',repeat('a',64)," +
    "(to_jsonb(r) - 'operator_id' - 'normalized_vehicle' - 'amount') || jsonb_build_object('amount',r.amount::text),now() FROM apollo_rates_transfers r;" +
    "INSERT INTO apollo_reservation_sequences (operator_id,last_number) VALUES ('operator-i21',2);" +
    "INSERT INTO apollo_reservations (operator_id,id,branch_id,code,type,holder_name,adults,children,infants,source,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000006',null,'R-000001','transfer','Synthetic backup holder',2,0,0,'office',1);" +
    "INSERT INTO apollo_reservation_members (operator_id,reservation_id,position,name) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000006',1,'Synthetic backup member');" +
    "INSERT INTO apollo_reservation_routes (operator_id,id,reservation_id,position,origin_id,destination_id,kind,lead_name,adults,children,infants,mode,scheduled_at,business_date,zone_id,rate_status,rate_id,rate_revision,rate_amount,rate_charge_unit,rate_currency,rate_vehicle,rate_max_passengers,total_amount,total_status) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000007','10000000-0000-4000-a000-000000000006',1,'10000000-0000-4000-a000-000000000004','10000000-0000-4000-a000-000000000002','arrival',NULL,NULL,NULL,NULL,'private','2031-01-01T14:00:00+00:00','2031-01-01','10000000-0000-4000-a000-000000000001','authorized','10000000-0000-4000-a000-000000000005',1,0.10,'service','USD','Synthetic van',4,0.10,'calculated');" +
    "INSERT INTO apollo_reservation_changes (operator_id,operation_id,entity_id,actor_user_id,actor_membership_id,fingerprint,after,occurred_at) " +
    "SELECT r.operator_id,'10000000-0000-4000-a000-000000000008',r.id,1,'10000000-0000-4000-a000-000000000003',repeat('a',64)," +
    "jsonb_build_object('id',r.id,'revision',r.revision,'routes',jsonb_build_array(jsonb_build_object(" +
    "'id',route.id,'kind',route.kind,'lead_name',route.lead_name,'adults',route.adults,'children',route.children,'infants',route.infants," +
    "'effective',jsonb_build_object('lead_name',r.holder_name,'adults',r.adults,'children',r.children,'infants',r.infants)))),now() " +
    "FROM apollo_reservations r JOIN apollo_reservation_routes route ON route.operator_id=r.operator_id AND route.reservation_id=r.id " +
    "WHERE r.operator_id='operator-i21' AND r.id='10000000-0000-4000-a000-000000000006' AND route.position=1;" +
    "INSERT INTO apollo_excursions (operator_id,id,name,description,active,duration_minutes,transport_included,children_allowed,infants_allowed,min_passengers,max_passengers,weekdays,seasons,closed_dates,supplier_ids,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000009','Synthetic backup excursion',null,true,120,true,true,false,1,10,'[1,2,3]','[]','[]','[]',1);" +
    "INSERT INTO apollo_excursion_shifts (operator_id,excursion_id,id,position,name,departure_time,active) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000009','10000000-0000-4000-a000-000000000010',1,'Morning','09:00',true);" +
    "INSERT INTO apollo_excursion_pickups (operator_id,id,excursion_id,place_id,shift_id,supplier_id,pickup_time,location,instructions,active,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000011','10000000-0000-4000-a000-000000000009','10000000-0000-4000-a000-000000000002','10000000-0000-4000-a000-000000000010',null,'08:15','Main lobby',null,true,1);" +
    "INSERT INTO apollo_excursion_changes (operator_id,operation_id,actor_user_id,actor_membership_id,entity,entity_id,fingerprint,after,occurred_at) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000012',1,'10000000-0000-4000-a000-000000000003','excursions','10000000-0000-4000-a000-000000000009',repeat('a',64),'{\"id\":\"10000000-0000-4000-a000-000000000009\",\"revision\":1}'::jsonb,now());");
  source.sql("INSERT INTO apollo_rates_excursions (operator_id,id,excursion_id,shift_id,charge_unit,currency,amount,child_amount,infant_amount,unit_name,unit_capacity,starts_on,active,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000017','10000000-0000-4000-a000-000000000009','10000000-0000-4000-a000-000000000010','person','USD',80.00,40.00,0.00,null,null,'2031-01-01',true,1)," +
    "('operator-i21','10000000-0000-4000-a000-000000000018','10000000-0000-4000-a000-000000000009',null,'unit','USD',75.50,null,null,'Synthetic buggy',2,'2031-01-01',true,1);" +
    "INSERT INTO apollo_rates_excursion_changes (operator_id,operation_id,entity_id,actor_user_id,actor_membership_id,fingerprint,after,occurred_at) " +
    "SELECT r.operator_id,r.id,r.id,1,'10000000-0000-4000-a000-000000000003',repeat('a',64)," +
    "to_jsonb(r) - 'operator_id' - 'normalized_unit_name',now() FROM apollo_rates_excursions r;");
  source.sql("INSERT INTO apollo_rates_supplier_transfers (operator_id,id,supplier_id,origin_id,zone_id,mode,vehicle,max_passengers,charge_unit,currency,amount,child_amount,infant_amount,starts_on,applies_both_directions,active,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000070','10000000-0000-4000-a000-000000000072','10000000-0000-4000-a000-000000000004'," +
    "'10000000-0000-4000-a000-000000000001','shared','Synthetic bus',40,'person','DOP',900.00,450.00,0.00,'2031-01-01',true,true,1);" +
    "INSERT INTO apollo_rates_supplier_excursions (operator_id,id,supplier_id,excursion_id,shift_id,charge_unit,currency,amount,unit_name,unit_capacity,starts_on,active,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000071','10000000-0000-4000-a000-000000000072','10000000-0000-4000-a000-000000000009',null,'unit','USD',40.00,'Synthetic buggy',2,'2031-01-01',true,1);" +
    [['transfer', 'vehicle'], ['excursion', 'unit_name']].map(([kind, name]) =>
      "INSERT INTO apollo_rates_supplier_" + kind + "_changes (operator_id,operation_id,entity_id,actor_user_id,actor_membership_id,fingerprint,after,occurred_at) " +
      "SELECT r.operator_id,r.id,r.id,1,'10000000-0000-4000-a000-000000000003',repeat('a',64)," +
      "to_jsonb(r) - 'operator_id' - 'normalized_" + name + "',now() FROM apollo_rates_supplier_" + kind + "s r;").join(''));
  source.sql(
    "INSERT INTO apollo_reservations (operator_id,id,code,type,holder_name,email,adults,children,infants,source,status,status_reason,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000013','R-000002','excursion','Synthetic excursion holder','fixture@example.invalid',2,0,0,'office','cancelled','Synthetic cancellation reason',2);" +
    "INSERT INTO apollo_reservation_excursions (operator_id,reservation_id,excursion_id,excursion_name,service_date,shift_id,shift_name,shift_time,pickup_time,pickup_location,pickup_time_overridden,pickup_location_overridden,rate_status,rate_id,rate_revision,rate_charge_unit,rate_currency,rate_amount,rate_unit_name,rate_unit_capacity,rate_units,rate_lines,total_amount,total_status) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000013','10000000-0000-4000-a000-000000000009','Synthetic backup excursion','2031-01-01'," +
    "'10000000-0000-4000-a000-000000000010','Morning','09:00','08:15','Main lobby',true,true,'authorized','10000000-0000-4000-a000-000000000018',1,'unit','USD',75.50,'Synthetic buggy',2,2," +
    "'[{\"concept\":\"unit\",\"quantity\":2,\"unit_amount\":\"75.50\",\"subtotal\":\"151.00\"}]',151.00,'calculated');" +
    "UPDATE apollo_reservations SET status='suspended',status_reason='Synthetic suspension reason',revision=2 WHERE operator_id='operator-i21' AND id='10000000-0000-4000-a000-000000000006';" +
    "INSERT INTO apollo_operations_services (operator_id,id,route_id,reservation_id,branch_id) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000014','10000000-0000-4000-a000-000000000007','10000000-0000-4000-a000-000000000006',null);" +
    "INSERT INTO apollo_operations_services (operator_id,id,service_type,route_id,reservation_id,branch_id) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000016','excursion',null,'10000000-0000-4000-a000-000000000013',null);" +
    "INSERT INTO apollo_operations_drivers (operator_id,id,name,phone,languages,license_expires_on,active,unavailability,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000019','Synthetic driver',null,'[\"es\"]','2032-01-01',true,'[]',1);" +
    "INSERT INTO apollo_operations_vehicles (operator_id,id,name,plate,vehicle_type,passenger_capacity,luggage_capacity,active,unavailability,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000020','Synthetic van',null,'Van',8,null,true,'[]',1);" +
    "INSERT INTO apollo_operations_fleet_changes (operator_id,operation_id,actor_user_id,actor_membership_id,entity,entity_id,fingerprint,after,occurred_at) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000019',1,'10000000-0000-4000-a000-000000000003','drivers','10000000-0000-4000-a000-000000000019',repeat('a',64),'{\"revision\":1}'::jsonb,now())," +
    "('operator-i21','10000000-0000-4000-a000-000000000020',1,'10000000-0000-4000-a000-000000000003','vehicles','10000000-0000-4000-a000-000000000020',repeat('a',64),'{\"revision\":1}'::jsonb,now());" +
    "INSERT INTO apollo_operations_missions (operator_id,id,planning_status,execution_status,route_changed,assignment_kind,driver_name,vehicle_label,driver_id,vehicle_id,closed,closed_cause,closed_scheduled_at,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000015','assigned','pending',false,'own','Synthetic driver','Synthetic van','10000000-0000-4000-a000-000000000019','10000000-0000-4000-a000-000000000020',true,'reservation_suspended','2031-01-01T14:00:00+00:00',2);" +
    "INSERT INTO apollo_operations_missions (operator_id,id,service_type,planning_status,execution_status,route_changed,assignment_kind,supplier_id,driver_name,vehicle_label,closed,closed_cause,closed_scheduled_at,no_show_evidence,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000017','excursion','unassigned','pending',false,null,null,null,null,true,'reservation_cancelled','2031-01-01T12:15:00+00:00',null,2);" +
    "INSERT INTO apollo_operations_mission_services (operator_id,mission_id,service_id,position) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000015','10000000-0000-4000-a000-000000000014',1)," +
    "('operator-i21','10000000-0000-4000-a000-000000000017','10000000-0000-4000-a000-000000000016',1);" +
    "INSERT INTO apollo_operations_services (operator_id,id,origin,route_id,reservation_id,branch_id) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000021','go_show',null,null,null);" +
    "INSERT INTO apollo_operations_unplanned_services (operator_id,service_id,lead_name,adults,children,infants,origin_id,destination_id,kind,scheduled_at,business_date,mode,claimed_agency_name,authorized_by,authorization_reason,evidence_kinds) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000021','Synthetic walk-in',2,0,0,'10000000-0000-4000-a000-000000000001','10000000-0000-4000-a000-000000000002','arrival','2031-01-01T15:00:00+00:00','2031-01-01','private','Synthetic claimed agency','Synthetic dispatcher','Synthetic authorization','[\"voucher\"]');" +
    "INSERT INTO apollo_operations_regularizations (operator_id,service_id,status,resolution,linked_service_id,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000021','pending',null,null,1);" +
    "INSERT INTO apollo_operations_regularization_events (operator_id,operation_id,service_id,actor_user_id,actor_membership_id,fingerprint,reason,before,after,occurred_at) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000021','10000000-0000-4000-a000-000000000021',1,'10000000-0000-4000-a000-000000000003',repeat('a',64),'Synthetic authorization',null,'{\"revision\":1}'::jsonb,now());" +
    "INSERT INTO apollo_operations_missions (operator_id,id,planning_status,execution_status,route_changed,closed,revision) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000022','unassigned','pending',false,false,1);" +
    "INSERT INTO apollo_operations_mission_services (operator_id,mission_id,service_id,position) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000022','10000000-0000-4000-a000-000000000021',1);" +
    "INSERT INTO apollo_operations_mission_events (operator_id,operation_id,mission_id,event_type,actor_user_id,actor_membership_id,fingerprint,changed_fields,after,occurred_at) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000073','10000000-0000-4000-a000-000000000017','mission_created',1,'10000000-0000-4000-a000-000000000003',repeat('a',64),'[]','{\"revision\":1}'::jsonb,now());" +
    "INSERT INTO apollo_operations_service_costs (operator_id,service_id,revision,mission_id,mission_revision,status,supplier_id,service_date,basis,rate_id,rate_revision,currency,amount,lines,candidates,committed_at,operation_id,actor_user_id,actor_membership_id,fingerprint) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000016',1,'10000000-0000-4000-a000-000000000017',1,'agreed','10000000-0000-4000-a000-000000000072','2031-01-01'," +
    "'{\"date\":\"2031-01-01\"}','10000000-0000-4000-a000-000000000071',1,'USD',40.00,'[]','[]',now()," +
    "'10000000-0000-4000-a000-000000000075',1,'10000000-0000-4000-a000-000000000003',repeat('a',64));" +
    "INSERT INTO apollo_operations_cost_repeats (operator_id,operation_id,service_id,revision,actor_user_id,actor_membership_id,fingerprint) VALUES " +
    "('operator-i21','10000000-0000-4000-a000-000000000074','10000000-0000-4000-a000-000000000016',1,1,'10000000-0000-4000-a000-000000000003',repeat('b',64));");
  // A pending supplier invoice keeps the original cost and the service even if Operations has since withdrawn it.
  source.sql(`BEGIN;
    INSERT INTO apollo_finance_supplier_invoices (operator_id,id,supplier_id,supplier_name,number,number_key,currency,invoice_date,
      service_count,committed_amount,base_amount,tax_amount,total_amount,needs_approval,registered_by_user_id,registered_at)
    SELECT 'operator-i21','10000000-0000-4000-a000-000000000074','10000000-0000-4000-a000-000000000072','Synthetic supplier',
      'B 7','B7','USD','2031-01-02',1,40,45,0,45,true,id,now() FROM users ORDER BY id LIMIT 1;
    INSERT INTO apollo_finance_supplier_invoice_lines (operator_id,invoice_id,position,service_id,type,service_date,no_show,cost_revision,
      committed_amount,base_amount,tax_treatment,tax_amount,total_amount)
    VALUES ('operator-i21','10000000-0000-4000-a000-000000000074',1,'10000000-0000-4000-a000-000000000016','excursion','2031-01-01',false,1,40,45,'exempt',0,45);
    INSERT INTO apollo_finance_approvals (operator_id,id,kind,subject_id,subject_revision,subject,reason,status,requested_by_user_id,requested_by_membership_id,requested_at,revision)
    SELECT operator_id,'10000000-0000-4000-a000-000000000075','supplier_invoice',id,1,'Synthetic invoice','Synthetic difference','pending',
      registered_by_user_id,'10000000-0000-4000-a000-000000000003',now(),1 FROM apollo_finance_supplier_invoices WHERE number_key='B7';
    INSERT INTO apollo_finance_supplier_payments (operator_id,id,approval_id,supplier_id,supplier_name,branch_id,cross_branch,payment_date,
      currency,method,reference,amount,allocation_count,registered_by_user_id,registered_at)
    SELECT operator_id,'10000000-0000-4000-a000-000000000076','10000000-0000-4000-a000-000000000077',supplier_id,supplier_name,
      'branch-a',false,'2031-01-03','DOP','transfer','Synthetic advance',9.01,0,registered_by_user_id,now() FROM apollo_finance_supplier_invoices WHERE number_key='B7';
    INSERT INTO apollo_finance_approvals (operator_id,id,kind,subject_id,subject_revision,subject,reason,status,requested_by_user_id,requested_by_membership_id,requested_at,revision)
    SELECT operator_id,approval_id,'supplier_payment',id,1,'Synthetic advance','Synthetic payment','pending',
      registered_by_user_id,'10000000-0000-4000-a000-000000000003',now(),1 FROM apollo_finance_supplier_payments;
    COMMIT;`);
  stage = 'seed-valid-access';
  const oldAccess = await seedAccess(source, seed, secret => canonical(source, 'code', secret));
  const originalEnvironment = readFileSync(join(target.runtime, 'environment/.env.apollo'), 'utf8');
  const targetEnvironment = originalEnvironment.replace(/^APP_KEY=.*$/m, `APP_KEY=${source.secrets[0]}`) + `APOLLO_LOCAL_SMTP_PORT=${mail.port}\n`;
  writeFileSync(join(target.runtime, 'environment/.env.apollo'), targetEnvironment);
  const descriptor = { ...target.descriptor, installation_id: source.descriptor.installation_id, trusted_origin };
  writeFileSync(target.descriptorFile, JSON.stringify(descriptor));
  // Drop only the binding created by our disposable fixture, never an external DB.
  target.sql('DROP SCHEMA apollo_platform CASCADE; ALTER ROLE i21_runtime NOLOGIN;');
  source.sql('ALTER ROLE i21_runtime NOLOGIN;'); runtimeOffline(source); pristine(target);
  const sourceControl = control(source); let targetControl = control(target);
  const privateFile = join(source.runtime, 'storage/app/private/passenger.txt');
  const publicFile = join(source.runtime, 'storage/app/public/brand.txt');
  writeFileSync(privateFile, 'Synthetic passenger private document'); writeFileSync(publicFile, 'Synthetic operator asset');
  const databaseBefore = snapshot(source);
  const archive = join(owned, 'snapshot'); const backupWork = join(owned, 'backup-work');
  const restoreWork = join(owned, 'restore-work');
  stage = 'offline-source-policy';
  source.sql('ALTER ROLE i21_runtime LOGIN;');
  await assert.rejects(backupOperator({ control: sourceControl, key, directory: archive, workDirectory: backupWork }), { code: 'backup_unavailable' });
  assert.equal(existsSync(archive), false); source.sql('ALTER ROLE i21_runtime NOLOGIN;');
  stage = 'real-dump-encryption';
  const backed = await backupOperator({ control: sourceControl, key, directory: archive, workDirectory: backupWork });
  assert.ok(backed.file_count >= 3); assert.equal(existsSync(backupWork), false);
  const options = () => ({ control: targetControl, key, directory: archive, workDirectory: restoreWork });
  stage = 'foreign-and-corrupt-rejection';
  await assert.rejects(restoreOperator({ ...options(), key: randomBytes(32) }), { code: 'backup_unavailable' }); pristine(target);
  stage = 'stale-control-descriptor-rejection';
  // Keep the already-created control: it must not keep trusting a cached
  // descriptor after an on-disk identity change. No SQL or files may be restored.
  writeFileSync(target.descriptorFile, JSON.stringify({ ...descriptor, key_reference: 'keyref:operator-a/changed' }));
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  writeFileSync(target.descriptorFile, JSON.stringify(descriptor));
  stage = 'foreign-and-corrupt-rejection';
  for (const changed of [{ operator_id: 'operator-foreign' }, { installation_id: source.descriptor.installation_id.replace(/^./, source.descriptor.installation_id[0] === 'a' ? 'b' : 'a') }, { environment: 'staging' }]) {
    writeFileSync(target.descriptorFile, JSON.stringify({ ...descriptor, ...changed })); targetControl = control(target);
    await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  }
  writeFileSync(target.descriptorFile, JSON.stringify(descriptor)); targetControl = control(target);
  writeFileSync(join(target.runtime, 'environment/.env.apollo'), originalEnvironment);
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  writeFileSync(join(target.runtime, 'environment/.env.apollo'), targetEnvironment);
  const ciphertextPath = join(archive, '00001.enc'); const ciphertext = readFileSync(ciphertextPath);
  writeFileSync(ciphertextPath, ciphertext.subarray(0, ciphertext.length - 1));
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  writeFileSync(ciphertextPath, ciphertext);
  stage = 'nonempty-destination-rejection';
  target.sql('CREATE TABLE public.synthetic_existing (value text); INSERT INTO public.synthetic_existing VALUES (\'keep\');');
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' });
  assert.equal(target.sql('SELECT value FROM public.synthetic_existing'), 'keep'); target.sql('DROP TABLE public.synthetic_existing;');
  const existing = join(target.runtime, 'storage/app/private/existing.txt'); writeFileSync(existing, 'keep');
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); assert.equal(readFileSync(existing, 'utf8'), 'keep');
  // Exact synthetic marker removal through the test's owned hierarchy.
  const { unlinkSync } = await import('node:fs'); unlinkSync(existing); pristine(target);
  stage = 'reserved-prefix-and-runtime-connect-rejection';
  // `_` is a LIKE wildcard: a populated pgx_* schema is user data, not a reserved pg_ schema.
  target.sql('CREATE SCHEMA pgx_finance; CREATE TABLE pgx_finance.ledger (value text);');
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' });
  target.sql('DROP SCHEMA pgx_finance CASCADE;'); pristine(target);
  // Without CONNECT on its own database the runtime could not start once LOGIN is re-enabled.
  target.sql('REVOKE CONNECT ON DATABASE apollo_i21 FROM i21_runtime;');
  await assert.rejects(restoreOperator(options()), { code: 'backup_unavailable' }); pristine(target);
  target.sql('GRANT CONNECT ON DATABASE apollo_i21 TO i21_runtime;'); pristine(target);
  stage = 'atomic-restore-postcondition';
  source.sql('GRANT UPDATE ON apollo_platform.installation_binding TO i21_runtime;');
  const unsafeArchive = join(owned, 'unsafe-snapshot');
  await backupOperator({ control: sourceControl, key, directory: unsafeArchive, workDirectory: backupWork });
  source.sql('REVOKE UPDATE ON apollo_platform.installation_binding FROM i21_runtime;');
  await assert.rejects(restoreOperator({ ...options(), directory: unsafeArchive }), { code: 'backup_unavailable' }); pristine(target);
  assert.equal(existsSync(restoreWork), false);
  stage = 'real-recovery';
  const recovered = await restoreOperator(options()); assert.equal(recovered.status, 'restored-offline');
  assert.equal(recovered.snapshot_id, backed.snapshot_id); assert.equal(existsSync(restoreWork), false); runtimeOffline(target);
  assert.deepEqual(snapshot(target), databaseBefore); assert.deepEqual(snapshot(source), databaseBefore);
  for (const name of ['private/passenger.txt', 'public/brand.txt']) {
    assert.deepEqual(readFileSync(join(target.runtime, 'storage/app', name)), readFileSync(join(source.runtime, 'storage/app', name)));
  }
  stage = 'pending-restore-runtime-fence';
  const activation = { control: targetControl, restoreId: recovered.restore_id };
  await assert.rejects(activateRestoredOperator({ ...activation, restoreId: randomUUID() }), { code: 'backup_unavailable' });
  runtimeOffline(target);
  // A deliberate negative control on this disposable database. The receipt
  // must fence both launchers even if an operator enables LOGIN out of order.
  target.sql('ALTER ROLE i21_runtime LOGIN;');
  try {
    assert.throws(() => runDeploymentCommand(target.descriptorFile, 'apollo:about'), { code: 'runtime_command_failed' });
    await assert.rejects(launchDeploymentHttp(target.descriptorFile, { readyTimeoutMs: 1500 }), { code: 'http_start_failed' });
    await assert.rejects(launchDeploymentWorker(target.descriptorFile), { code: 'worker_binding_rejected' });
  }
  finally { target.sql('ALTER ROLE i21_runtime NOLOGIN;'); }
  runtimeOffline(target); assert.deepEqual(snapshot(target), databaseBefore);

  stage = 'atomic-activation-failure';
  target.sql('ALTER TABLE failed_jobs RENAME TO activation_fixture_failed_jobs;');
  try { await assert.rejects(activateRestoredOperator(activation), { code: 'backup_unavailable' }); }
  finally { target.sql('ALTER TABLE activation_fixture_failed_jobs RENAME TO failed_jobs;'); }
  runtimeOffline(target); assert.deepEqual(snapshot(target), databaseBefore);
  assert.equal(target.sql('SELECT (activated_at IS NULL AND audit IS NULL) FROM apollo_platform.restore_activations'), 't');

  stage = 'lost-activation-acknowledgment';
  const lostAck = { ...targetControl, async activate(...args) {
    assert.equal(await targetControl.activate(...args), true);
    throw new Error('Synthetic acknowledgment loss');
  } };
  await assert.rejects(activateRestoredOperator({ ...activation, control: lostAck }), { code: 'backup_recovery_uncertain' });
  runtimeOffline(target); assert.equal(mail.messages.length, 0);
  const receipt = () => target.sql("SELECT activated_at::text || ':' || audit::text FROM apollo_platform.restore_activations");
  const recorded = receipt(); assert.ok(recorded);
  stage = 'idempotent-activation-retry';
  const active = JSON.parse(run(process.execPath, [join(root, 'scripts/platform/backup/activate.mjs'),
    target.descriptorFile, target.controlFile, recovered.restore_id], { cwd: root, timeout: 90_000 }));
  assert.deepEqual(active, { restore_id: recovered.restore_id, status: 'activated-offline' });
  assert.equal(receipt(), recorded); runtimeOffline(target);
  assert.equal(target.sql("SELECT audit->'quarantined_jobs' FROM apollo_platform.restore_activations"), '{"failed": 1, "pending": 1, "reserved": 1}');
  assert.equal(target.sql("SELECT audit->>'database_actor' FROM apollo_platform.restore_activations"), 'postgres');
  assert.equal(target.sql("SELECT count(*) FROM apollo_platform.restored_job_quarantine WHERE original_row->>'payload' IS NOT NULL"), '3');
  assert.equal(target.sql('SELECT count(*) FROM sessions'), '0');
  assert.equal(target.sql('SELECT count(*) FROM password_reset_tokens'), '0');
  assert.equal(target.sql('SELECT count(*) FROM apollo_identity_mfa_recovery_states WHERE revision = 2 AND pending'), '2');
  assert.equal(target.sql('SELECT count(*) FROM apollo_identity_mfa_recovery_challenges WHERE encrypted_secret IS NOT NULL'), '0');
  assert.equal(target.sql('SELECT count(*) FROM apollo_identity_mfa_recovery_grants'), '2');
  assert.equal(target.sql("SELECT NOT has_table_privilege('i21_runtime', 'apollo_platform.restored_job_quarantine', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_any_column_privilege('i21_runtime', 'apollo_platform.restore_activations', 'INSERT,UPDATE,REFERENCES')"), 't');
  stage = 'recovered-canonical-key-and-privileges';
  assert.equal(target.sql("SELECT has_table_privilege('i21_runtime','apollo_platform.installation_binding','SELECT') AND NOT has_table_privilege('i21_runtime','apollo_platform.installation_binding','INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_database_privilege('i21_runtime','postgres','CONNECT')"), 't');
  assert.equal(target.sql("SELECT has_column_privilege('i21_runtime','public.apollo_rates_transfers','amount','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_rates_transfers','applies_both_directions','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_rates_transfers','operator_id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_rates_transfers','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_rates_transfer_changes','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_rates_transfer_changes','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_rates_transfer_changes','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_rates_transfers','child_amount','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_rates_transfers','infant_amount','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_rates_excursions','amount','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_rates_excursions','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_rates_excursions','id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_rates_excursions','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_rates_excursion_changes','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_rates_excursion_changes','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_rates_excursion_changes','DELETE,TRUNCATE') " +
    ['transfer', 'excursion'].map(kind => "AND has_column_privilege('i21_runtime','public.apollo_rates_supplier_" + kind + "s','amount','UPDATE') " +
      "AND has_column_privilege('i21_runtime','public.apollo_rates_supplier_" + kind + "s','supplier_id','UPDATE') " +
      "AND NOT has_column_privilege('i21_runtime','public.apollo_rates_supplier_" + kind + "s','operator_id','UPDATE') " +
      "AND NOT has_column_privilege('i21_runtime','public.apollo_rates_supplier_" + kind + "s','id','UPDATE') " +
      "AND NOT has_table_privilege('i21_runtime','public.apollo_rates_supplier_" + kind + "s','DELETE,TRUNCATE') " +
      "AND has_table_privilege('i21_runtime','public.apollo_rates_supplier_" + kind + "_changes','INSERT') " +
      "AND NOT has_any_column_privilege('i21_runtime','public.apollo_rates_supplier_" + kind + "_changes','UPDATE') " +
      "AND NOT has_table_privilege('i21_runtime','public.apollo_rates_supplier_" + kind + "_changes','DELETE,TRUNCATE') ").join('') +
    "AND has_column_privilege('i21_runtime','public.apollo_reservations','holder_name','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_reservations','status','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_reservations','status_reason','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservations','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservations','id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservations','branch_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservations','code','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservations','type','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservations','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_reservation_routes','scheduled_at','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_reservation_routes','flight_departure_at','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservation_routes','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservation_routes','id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservation_routes','reservation_id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservation_routes','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_reservation_routes','rate_child_amount','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_reservation_excursions','total_amount','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_reservation_excursions','rate_lines','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservation_excursions','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservation_excursions','reservation_id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservation_excursions','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_members','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_members','INSERT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_members','UPDATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_members','DELETE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservation_members','TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_reservation_sequences','last_number','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_reservation_sequences','operator_id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservation_sequences','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_changes','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_reservation_changes','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservation_changes','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_voucher_issues','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_voucher_issues','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_reservation_voucher_issues','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservation_voucher_issues','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_voucher_requests','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_voucher_requests','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_reservation_voucher_requests','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservation_voucher_requests','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_voucher_settings','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_reservation_voucher_settings','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_reservation_voucher_settings','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_reservation_voucher_settings','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_excursions','name','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_excursions','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_excursions','id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_excursions','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_excursion_shifts','name','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_excursion_shifts','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_excursion_shifts','excursion_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_excursion_shifts','id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_excursion_shifts','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_excursion_pickups','location','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_excursion_pickups','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_excursion_pickups','id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_excursion_pickups','excursion_id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_excursion_pickups','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_excursion_changes','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_excursion_changes','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_excursion_changes','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_operations','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_operations','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_operations','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_operations','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_entries','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_entries','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_entries','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_entries','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_invoices','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_invoices','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_invoices','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_invoices','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_invoice_lines','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_invoice_lines','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_invoice_lines','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_invoice_lines','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_invoice_documents','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_invoice_documents','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_invoice_documents','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_invoice_documents','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_credit_note_documents','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_credit_note_documents','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_credit_note_documents','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_credit_note_documents','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_books','SELECT') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_books','INSERT,UPDATE,DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_credit_requests','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_credit_requests','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_credit_requests','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_credit_requests','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_credit_notes','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_credit_notes','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_credit_notes','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_credit_notes','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_credit_note_lines','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_credit_note_lines','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_credit_note_lines','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_credit_note_lines','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_receipts','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_receipts','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_receipts','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_receipts','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_receipt_reversals','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_receipt_reversals','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_receipt_reversals','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_receipt_reversals','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_receipt_applications','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_receipt_applications','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_receipt_applications','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_receipt_applications','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_receipt_releases','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_receipt_releases','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_receipt_releases','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_receipt_releases','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_cash_closings','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_cash_closings','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_cash_closings','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_cash_closings','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_cash_reopenings','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_cash_reopenings','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_cash_reopenings','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_cash_reopenings','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_cash_adjustments','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_cash_adjustments','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_cash_adjustments','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_cash_adjustments','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_deposits','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_deposits','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_deposits','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_deposits','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_deposit_reversals','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_deposit_reversals','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_deposit_reversals','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_deposit_reversals','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_box_movements','SELECT') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_box_movements','INSERT,UPDATE,DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_bank_reconciliations','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_bank_reconciliations','INSERT') " +
    "AND has_column_privilege('i21_runtime','public.apollo_finance_bank_reconciliations','status','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_finance_bank_reconciliations','branch_id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_bank_reconciliations','UPDATE,DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_bank_sheets','SELECT') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_bank_sheets','INSERT,UPDATE,DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoices','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoices','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_supplier_invoices','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoices','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_lines','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_lines','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_supplier_invoice_lines','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_lines','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_postings','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_postings','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_supplier_invoice_postings','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_postings','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_voids','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_voids','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_finance_supplier_invoice_voids','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_supplier_invoice_voids','DELETE,TRUNCATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_provisionings','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_accounts','SELECT') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_accounts','INSERT,UPDATE,DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_finance_journals','SELECT') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_journals','INSERT,UPDATE,DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.accounts_accounts','SELECT') " +
    "AND NOT has_table_privilege('i21_runtime','public.accounts_accounts','INSERT,UPDATE,DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.accounts_journals','SELECT') " +
    "AND NOT has_table_privilege('i21_runtime','public.accounts_journals','INSERT,UPDATE,DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_finance_exchange_rates','rate','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_finance_exchange_rates','rate_date','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_exchange_rates','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_finance_periods','status','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_finance_periods','month','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_finance_approvals','status','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_finance_approvals','requested_by_user_id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_periods','DELETE,TRUNCATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_finance_approvals','DELETE,TRUNCATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.accounts_account_moves','DELETE,TRUNCATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.accounts_account_move_lines','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_services','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_services','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_services','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_services','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_mission_services','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_mission_services','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_mission_services','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_mission_services','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_mission_stops','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_mission_stops','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_mission_stops','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_mission_stops','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_missions','planning_status','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_missions','execution_status','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_missions','route_changed','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_missions','closed_cause','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_missions','closed_scheduled_at','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_missions','no_show_evidence','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_missions','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_missions','id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_missions','branch_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_missions','service_type','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_missions','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_drivers','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_drivers','INSERT') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_drivers','name','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_drivers','active','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_drivers','unavailability','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_drivers','revision','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_drivers','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_drivers','id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_drivers','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_vehicles','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_vehicles','INSERT') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_vehicles','name','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_vehicles','active','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_vehicles','passenger_capacity','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_vehicles','revision','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_vehicles','operator_id','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_vehicles','id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_vehicles','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_fleet_changes','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_fleet_changes','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_fleet_changes','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_fleet_changes','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_unplanned_services','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_unplanned_services','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_unplanned_services','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_unplanned_services','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_regularizations','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_regularizations','INSERT') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_regularizations','status','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_regularizations','resolution','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_regularizations','linked_service_id','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_regularizations','revision','UPDATE') " +
    "AND NOT has_column_privilege('i21_runtime','public.apollo_operations_regularizations','service_id','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_regularizations','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_regularization_events','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_regularization_events','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_regularization_events','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_regularization_events','DELETE,TRUNCATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_missions','driver_id','UPDATE') " +
    "AND has_column_privilege('i21_runtime','public.apollo_operations_missions','vehicle_id','UPDATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_mission_events','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_mission_events','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_mission_events','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_mission_events','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_service_costs','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_service_costs','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_service_costs','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_service_costs','DELETE,TRUNCATE') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_cost_repeats','SELECT') " +
    "AND has_table_privilege('i21_runtime','public.apollo_operations_cost_repeats','INSERT') " +
    "AND NOT has_any_column_privilege('i21_runtime','public.apollo_operations_cost_repeats','UPDATE') " +
    "AND NOT has_table_privilege('i21_runtime','public.apollo_operations_cost_repeats','DELETE,TRUNCATE')"), 't');
  for (const suffix of ['payments', 'allocations', 'payment_postings', 'payment_reversals', 'applications', 'release_requests', 'releases']) {
    const table = 'apollo_finance_supplier_' + suffix;
    assert.equal(target.sql(`SELECT has_table_privilege('i21_runtime','public.${table}','SELECT')
      AND has_table_privilege('i21_runtime','public.${table}','INSERT')
      AND NOT has_any_column_privilege('i21_runtime','public.${table}','UPDATE')
      AND NOT has_table_privilege('i21_runtime','public.${table}','DELETE,TRUNCATE')
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.${table}'::regclass AND tgname='${table}_append_only' AND tgenabled='O')`), 't', table);
  }
  assert.equal(target.sql(`SELECT p.amount, p.currency, p.reference, q.status, (SELECT count(*) FROM apollo_finance_supplier_active)
    FROM apollo_finance_supplier_payments p JOIN apollo_finance_approvals q ON (q.operator_id,q.id,q.subject_id)=(p.operator_id,p.approval_id,p.id)
    WHERE p.operator_id='operator-i21' AND q.kind='supplier_payment'`), '9.01|DOP|Synthetic advance|pending|0');
  assert.equal(target.sql(`SELECT i.number_key, l.committed_amount, l.total_amount, p.status, apollo_finance_supplier_invoice_stands(i.operator_id,i.id)
    FROM apollo_finance_supplier_invoices i JOIN apollo_finance_supplier_invoice_lines l ON (l.operator_id,l.invoice_id)=(i.operator_id,i.id)
    JOIN apollo_finance_approvals p ON (p.operator_id,p.subject_id)=(i.operator_id,i.id)
    WHERE i.operator_id='operator-i21' AND l.service_id='10000000-0000-4000-a000-000000000016' AND p.kind='supplier_invoice'`), 'B7|40.00|45.00|pending|t');
  assert.equal(target.sql("SELECT last_value FROM users_id_seq"), source.sql("SELECT last_value FROM users_id_seq"));
  stage = 'activated-http-and-worker';
  target.sql('ALTER ROLE i21_runtime LOGIN;');
  try {
    canonical(target, 'verify');
    await checkActivatedAccess(target, seed, oldAccess, mail, secret => canonical(target, 'code', secret));
  } finally { target.sql('ALTER ROLE i21_runtime NOLOGIN;'); }
  runtimeOffline(target);
  // Two independent fixtures: the first restores without a publication binding, so
  // its rejection can only come from key drift; the second carries the binding.
  const driftFixture = async (name, register) => {
    mkdirSync(join(owned, name));
    const fixture = await i21Fixture(join(owned, name));
    register(fixture); // cleanup sees the container before any step that can fail
    const environmentFile = join(fixture.runtime, 'environment/.env.apollo');
    const environment = readFileSync(environmentFile, 'utf8').replace(/^APP_KEY=.*$/m, `APP_KEY=${source.secrets[0]}`);
    writeFileSync(environmentFile, environment);
    writeFileSync(fixture.descriptorFile, JSON.stringify({ ...fixture.descriptor, installation_id: source.descriptor.installation_id }));
    fixture.sql('DROP SCHEMA apollo_platform CASCADE; ALTER ROLE i21_runtime NOLOGIN;');
    pristine(fixture);
    return { fixture, environmentFile, environment, control: control(fixture) };
  };
  const changedKey = `base64:${randomBytes(32).toString('base64')}`;
  const drifting = (drift, publication) => ({ ...drift.control, async restore(...args) {
    await drift.control.restore(...args, ...(publication ? [publication] : []));
    writeFileSync(drift.environmentFile, drift.environment.replace(/^APP_KEY=.*$/m, `APP_KEY=${changedKey}`));
  } });

  stage = 'postcommit-key-drift';
  const drift = await driftFixture('drift-target', fixture => { driftTarget = fixture; });
  await assert.rejects(restoreOperator({ control: drifting(drift), key, directory: archive, workDirectory: restoreWork }),
    { code: 'backup_recovery_uncertain' });
  runtimeOffline(driftTarget);
  assert.deepEqual(snapshot(driftTarget), databaseBefore);
  assert.deepEqual(readFileSync(join(driftTarget.runtime, 'storage/app/private/passenger.txt')), readFileSync(privateFile));
  assert.equal(existsSync(restoreWork), false);
  stage = 'unverified-restore-cannot-activate';
  writeFileSync(drift.environmentFile, drift.environment);
  await assert.rejects(activateRestoredOperator({ control: drift.control,
    restoreId: driftTarget.sql('SELECT restore_id FROM apollo_platform.restore_activations') }), { code: 'backup_unavailable' });
  runtimeOffline(driftTarget);

  stage = 'publication-receipt-key-drift';
  const publication = {
    manifest_sha256: hash(readFileSync(join(archive, 'manifest.bin'))),
    candidate_device: '123',
    candidate_inode: '456',
  };
  const { snapshot_id: snapshotId } = backed;
  const bound = await driftFixture('bound-target', fixture => { boundTarget = fixture; });
  await assert.rejects(restoreOperator({ control: drifting(bound, publication), key, directory: archive, workDirectory: restoreWork }),
    { code: 'backup_recovery_uncertain' });
  runtimeOffline(boundTarget);
  const restoreId = boundTarget.sql('SELECT restore_id FROM apollo_platform.restore_activations');
  await assert.rejects(bound.control.publicationStatus(restoreId, snapshotId, publication), { code: 'backup_unavailable' });
  await assert.rejects(bound.control.verifyPublication(restoreId, snapshotId, publication), { code: 'backup_unavailable' });
  assert.equal(boundTarget.sql('SELECT published_at IS NULL AND verified_at IS NULL FROM apollo_platform.restore_activations'), 't');
  writeFileSync(bound.environmentFile, bound.environment);
  stage = 'publication-receipt-identity';
  assert.equal(await bound.control.publicationStatus(restoreId, snapshotId, publication), 'pending-publication');
  await assert.rejects(bound.control.verify(restoreId), { code: 'backup_unavailable' });
  for (const [id, snapshot, binding] of [
    [randomUUID(), snapshotId, publication],
    [restoreId, randomUUID(), publication],
    [restoreId, snapshotId, { ...publication, manifest_sha256: hash('another manifest') }],
    [restoreId, snapshotId, { ...publication, candidate_device: '124' }],
    [restoreId, snapshotId, { ...publication, candidate_inode: '457' }],
  ]) {
    await assert.rejects(bound.control.publicationStatus(id, snapshot, binding), { code: 'backup_unavailable' });
    await assert.rejects(bound.control.verifyPublication(id, snapshot, binding), { code: 'backup_unavailable' });
    assert.equal(await bound.control.publicationStatus(restoreId, snapshotId, publication), 'pending-publication');
  }
  await bound.control.verifyPublication(restoreId, snapshotId, publication);
  assert.equal(await bound.control.publicationStatus(restoreId, snapshotId, publication), 'published');
  const publicationTimes = () => boundTarget.sql("SELECT published_at::text || ':' || verified_at::text FROM apollo_platform.restore_activations");
  const certified = publicationTimes();
  assert.ok(certified);
  await bound.control.verifyPublication(restoreId, snapshotId, publication);
  assert.equal(publicationTimes(), certified);
  assert.equal((await activateRestoredOperator({ control: bound.control, restoreId })).status, 'activated-offline');
  assert.equal(await bound.control.publicationStatus(restoreId, snapshotId, publication), 'activated');
  await assert.rejects(bound.control.verifyPublication(restoreId, snapshotId, publication), { code: 'backup_unavailable' });
  runtimeOffline(boundTarget);
} catch (error) {
  failure = new Error(`Apollo operator backup recovery failed at ${stage}${error?.code ? ` (${error.code})` : ''}.`);
}
finally {
  key.fill(0);
  try { await mail?.close(); } catch { failure = new Error('Apollo backup SMTP fixture cleanup failed.'); }
  for (const f of [boundTarget, driftTarget, target, source]) {
    try { await f?.close(); }
    catch (error) {
      // Keep the cause for diagnosis, with every fixture secret redacted.
      let cause = String(error?.message ?? error).split('\n')[0].slice(0, 300);
      for (const secret of (f?.secrets ?? [])) if (secret) cause = cause.split(secret).join('[redacted]');
      failure = new Error(`Apollo backup fixture container cleanup failed: ${cause}`);
    }
  }
  try {
    assert.equal(dirname(owned), parent); assert.match(basename(owned), /^apollo-i21-backup-recovery-[A-Za-z0-9]+$/); assert.equal(realpathSync(owned), owned);
    rmSync(owned, { recursive: true, force: false });
  } catch { failure = new Error('Apollo backup fixture file cleanup failed.'); }
}
if (failure) throw failure;
console.log('Apollo operator backup recovery and activation verified');
