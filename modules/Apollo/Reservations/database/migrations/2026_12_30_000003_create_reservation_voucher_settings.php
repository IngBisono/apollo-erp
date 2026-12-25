<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_reservation_voucher_settings (
                operator_id varchar(64) NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                operation_id uuid NOT NULL,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                company jsonb NOT NULL CHECK (jsonb_typeof(company) = 'object'),
                instructions jsonb NOT NULL CHECK (jsonb_typeof(instructions->'transfer') = 'array' AND jsonb_typeof(instructions->'excursion') = 'array'),
                logo bytea CHECK (octet_length(logo) <= 1000000 AND substring(logo FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea),
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, revision),
                UNIQUE (operator_id, operation_id)
            );
            CREATE TRIGGER apollo_reservation_voucher_settings_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_reservation_voucher_settings FOR EACH STATEMENT EXECUTE FUNCTION apollo_reservations_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_reservation_voucher_settings IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_reservation_voucher_settings) THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with saved voucher settings';
                END IF;
            END $$;
            DROP TABLE apollo_reservation_voucher_settings;
            SQL);
    }
};
