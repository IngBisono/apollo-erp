-- Optional owner registration, executed ONLY by the existing control-plane.
-- psql --no-psqlrc --set=ON_ERROR_STOP=1 --single-transaction
-- Variables: database_name/operator_id/installation_id/runtime_role,
-- principal_id/owner_reference/policy_sha256/registration_id/registration_reference.
-- policy_sha256 hashes the EXACT UTF-8 policy file bytes, without normalization.
-- No runtime migration, replacement of owner, or repair of existing grants.
SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('apollo-installation-owner-registration', 0));
SELECT current_database() = :'database_name'
    AND current_user <> :'runtime_role'
    AND (SELECT count(*) = 1 FROM apollo_platform.installation_binding)
    AND EXISTS (
        SELECT 1 FROM apollo_platform.installation_binding b
        JOIN pg_catalog.pg_class c ON c.relname = 'installation_binding'
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'apollo_platform'
        JOIN pg_catalog.pg_roles r ON r.rolname = current_user
        WHERE b.singleton AND b.schema_version = 1 AND b.operator_id = :'operator_id'
            AND b.installation_id = :'installation_id'::uuid AND b.database_name = current_database()
            AND c.relkind = 'r' AND c.relowner = r.oid AND n.nspowner = r.oid
    ) AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = :'runtime_role') AS apollo_owner_control_safe \gset
\if :apollo_owner_control_safe
\else
DO $$ BEGIN RAISE EXCEPTION 'Owner registration control plane unavailable.'; END; $$;
\endif

SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='apollo_platform' AND c.relname='installation_owner') AS apollo_owner_exists \gset
\if :apollo_owner_exists
-- An identical replay only reads and compares; never resets timestamp or ACL.
\else
CREATE TABLE apollo_platform.installation_owner (
    singleton boolean PRIMARY KEY CHECK (singleton),
    schema_version smallint NOT NULL CHECK (schema_version = 1),
    operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
    installation_id uuid NOT NULL,
    principal_id varchar(256) NOT NULL CHECK (
        principal_id ~ '^(unix:(0|[1-9][0-9]{0,9})|windows:S-1-(0|[1-9][0-9]{0,14})(-(0|[1-9][0-9]{0,9})){1,15})$'
        AND CASE WHEN principal_id LIKE 'unix:%' THEN substring(principal_id FROM 6)::bigint <= 4294967295
            ELSE split_part(principal_id, '-', 3)::bigint <= 281474976710655
                AND 4294967295 >= ALL((string_to_array(principal_id, '-'))[4:]::bigint[]) END),
    owner_reference text NOT NULL CHECK (octet_length(owner_reference) BETWEEN 1 AND 200
        AND owner_reference = btrim(owner_reference) AND owner_reference !~ '[\x00-\x1f\x7f]'),
    policy_sha256 varchar(64) NOT NULL CHECK (policy_sha256 ~ '^[a-f0-9]{64}$'),
    registration_id uuid NOT NULL,
    registration_reference text NOT NULL CHECK (octet_length(registration_reference) BETWEEN 1 AND 200
        AND registration_reference = btrim(registration_reference) AND registration_reference !~ '[\x00-\x1f\x7f]'),
    registered_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(registered_at))
);
CREATE TRIGGER immutable_installation_owner
BEFORE UPDATE OR DELETE OR TRUNCATE ON apollo_platform.installation_owner
FOR EACH STATEMENT EXECUTE FUNCTION apollo_platform.reject_binding_change();
REVOKE ALL ON apollo_platform.installation_owner FROM PUBLIC, :"runtime_role";
GRANT SELECT ON apollo_platform.installation_owner TO :"runtime_role";
INSERT INTO apollo_platform.installation_owner
    (singleton, schema_version, operator_id, installation_id, principal_id, owner_reference,
        policy_sha256, registration_id, registration_reference)
VALUES (true, 1, :'operator_id', :'installation_id', :'principal_id', :'owner_reference',
    :'policy_sha256', :'registration_id', :'registration_reference');
\endif

SELECT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_catalog.pg_roles r ON r.rolname=current_user
        WHERE n.nspname='apollo_platform' AND c.relname='installation_owner'
            AND c.relkind='r' AND c.relowner=r.oid
            AND pg_catalog.has_table_privilege(:'runtime_role', c.oid, 'SELECT')
            AND NOT pg_catalog.has_table_privilege(:'runtime_role', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            AND NOT pg_catalog.has_any_column_privilege(:'runtime_role', c.oid, 'INSERT,UPDATE,REFERENCES')
    ) AND (SELECT count(*) = 1 FROM apollo_platform.installation_owner)
    AND EXISTS (SELECT 1 FROM apollo_platform.installation_owner WHERE singleton AND schema_version=1
        AND operator_id=:'operator_id' AND installation_id=:'installation_id'::uuid
        AND principal_id=:'principal_id' AND owner_reference=:'owner_reference' AND policy_sha256=:'policy_sha256'
        AND registration_id=:'registration_id'::uuid AND registration_reference=:'registration_reference')
    AS apollo_owner_matches \gset
\if :apollo_owner_matches
\else
DO $$ BEGIN RAISE EXCEPTION 'Owner registration is immutable.'; END; $$;
\endif
