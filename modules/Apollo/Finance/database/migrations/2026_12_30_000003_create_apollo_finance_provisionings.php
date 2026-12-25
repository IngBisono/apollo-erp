<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // The owner of the schema provisions from the console, without an Apollo user: the evidence is its database role.
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_provisionings (
                id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                operator_id varchar(64) NOT NULL REFERENCES apollo_finance_books (operator_id),
                company_id bigint NOT NULL,
                branches jsonb NOT NULL CHECK (jsonb_typeof(branches) = 'array'),
                created_accounts jsonb NOT NULL CHECK (jsonb_typeof(created_accounts) = 'array'),
                created_journals jsonb NOT NULL CHECK (jsonb_typeof(created_journals) = 'array'),
                changed_accounts jsonb NOT NULL CHECK (jsonb_typeof(changed_accounts) = 'array'),
                database_role varchar(63) NOT NULL DEFAULT session_user,
                occurred_at timestamptz NOT NULL DEFAULT now(),
                CHECK (jsonb_array_length(created_accounts) + jsonb_array_length(created_journals) + jsonb_array_length(changed_accounts) > 0)
            );
            CREATE TRIGGER apollo_finance_provisionings_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_provisionings FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_provisionings IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_provisionings) THEN
                    RAISE EXCEPTION 'Cannot roll back the finance provisionings: records exist';
                END IF;
            END $$;
            DROP TABLE apollo_finance_provisionings;
            SQL);
    }
};
