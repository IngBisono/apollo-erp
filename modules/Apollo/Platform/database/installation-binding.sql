-- Explicit control-plane provisioning, not an application migration or request.
-- Run with psql --no-psqlrc --set=ON_ERROR_STOP=1 --single-transaction and
-- database_name/operator_id/installation_id/runtime_role variables supplied.
-- The dedicated runtime role must already exist and must not own this database.
-- PUBLIC defaults are revoked below; other pre-existing CONNECT grants require
-- explicit control-plane review, never silent adoption or automatic revocation.
SELECT NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_database d
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(d.datacl, pg_catalog.acldefault('d', d.datdba))) acl
    WHERE d.datname = current_database() AND acl.privilege_type = 'CONNECT'
        AND acl.grantee <> 0 AND acl.grantee <> d.datdba
        AND acl.grantee <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = :'runtime_role')
) AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_database d
    WHERE d.datallowconn AND d.datname <> current_database()
        AND pg_catalog.has_database_privilege(:'runtime_role', d.oid, 'CONNECT')
) AS apollo_binding_acl_safe \gset
\if :apollo_binding_acl_safe
\else
DO $$ BEGIN RAISE EXCEPTION 'Dedicated database access is not exclusive.'; END; $$;
\endif

CREATE SCHEMA apollo_platform;
REVOKE ALL ON SCHEMA apollo_platform FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE :"database_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"database_name" TO :"runtime_role";

CREATE TABLE apollo_platform.installation_binding (
    singleton boolean PRIMARY KEY CHECK (singleton),
    schema_version smallint NOT NULL CHECK (schema_version = 1),
    operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
    installation_id uuid NOT NULL,
    database_name name NOT NULL CHECK (database_name = current_database())
);

INSERT INTO apollo_platform.installation_binding
    (singleton, schema_version, operator_id, installation_id, database_name)
VALUES (true, 1, :'operator_id', :'installation_id', :'database_name');

CREATE FUNCTION apollo_platform.reject_binding_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    RAISE EXCEPTION 'Installation binding is immutable.';
END;
$$;
REVOKE ALL ON FUNCTION apollo_platform.reject_binding_change() FROM PUBLIC;
CREATE TRIGGER immutable_installation_binding
BEFORE UPDATE OR DELETE OR TRUNCATE ON apollo_platform.installation_binding
FOR EACH STATEMENT EXECUTE FUNCTION apollo_platform.reject_binding_change();

REVOKE ALL ON apollo_platform.installation_binding FROM PUBLIC, :"runtime_role";
GRANT USAGE ON SCHEMA apollo_platform TO :"runtime_role";
GRANT SELECT ON apollo_platform.installation_binding TO :"runtime_role";
