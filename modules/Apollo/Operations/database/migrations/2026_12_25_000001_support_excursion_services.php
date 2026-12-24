<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_operations_services
                ADD COLUMN service_type varchar(16) NOT NULL DEFAULT 'transfer'
                    CONSTRAINT apollo_operations_services_type_check CHECK (service_type IN ('transfer', 'excursion')),
                ALTER COLUMN route_id DROP NOT NULL,
                ADD CONSTRAINT apollo_operations_services_route_type_check CHECK (
                    (service_type = 'transfer' AND route_id IS NOT NULL)
                    OR (service_type = 'excursion' AND route_id IS NULL)
                );
            CREATE UNIQUE INDEX apollo_operations_services_excursion_unique
                ON apollo_operations_services (operator_id, reservation_id) WHERE service_type = 'excursion';

            ALTER TABLE apollo_operations_missions
                ADD COLUMN service_type varchar(16) NOT NULL DEFAULT 'transfer'
                    CONSTRAINT apollo_operations_missions_service_type_check CHECK (service_type IN ('transfer', 'excursion')),
                ADD CONSTRAINT apollo_operations_missions_excursion_supplier_only_check
                    CHECK (service_type <> 'excursion' OR assignment_kind IS DISTINCT FROM 'own');

            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT IF EXISTS apollo_operations_mission_events_changed_fields_check,
                ADD CONSTRAINT apollo_operations_mission_events_changed_fields_check CHECK (
                    jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers","flight","lead_name","excursion","service_date","shift","lodging","pickup","supplier"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 7
                        ELSE changed_fields = '[]'::jsonb
                    END
                );
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_services, apollo_operations_missions, apollo_operations_mission_events IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_services WHERE service_type = 'excursion')
                    OR EXISTS (SELECT 1 FROM apollo_operations_missions WHERE service_type = 'excursion')
                    OR EXISTS (SELECT 1 FROM apollo_operations_mission_events
                        WHERE changed_fields ?| array['excursion','service_date','shift','lodging','pickup','supplier']) THEN
                    RAISE EXCEPTION 'Cannot roll back excursion operations support: excursion services or history exist';
                END IF;
            END $$;
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT IF EXISTS apollo_operations_mission_events_changed_fields_check,
                ADD CONSTRAINT apollo_operations_mission_events_changed_fields_check CHECK (
                    jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers","flight","lead_name"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 7
                        ELSE changed_fields = '[]'::jsonb
                    END
                );
            ALTER TABLE apollo_operations_missions
                DROP CONSTRAINT apollo_operations_missions_excursion_supplier_only_check,
                DROP CONSTRAINT apollo_operations_missions_service_type_check,
                DROP COLUMN service_type;
            DROP INDEX apollo_operations_services_excursion_unique;
            ALTER TABLE apollo_operations_services
                DROP CONSTRAINT apollo_operations_services_route_type_check,
                DROP CONSTRAINT apollo_operations_services_type_check,
                DROP COLUMN service_type,
                ALTER COLUMN route_id SET NOT NULL;
            SQL);
    }
};
