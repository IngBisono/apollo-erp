<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** Whoever registered a supplier invoice may also settle it with an advance. The payment itself keeps its second person. */
return new class extends Migration
{
    private const SEPARATE = 'THEN item.actor_user_id <> i.registered_by_user_id';

    private const SAME = 'THEN true';

    public function up(): void
    {
        $this->swap(self::SEPARATE, self::SAME);
    }

    public function down(): void
    {
        DB::transaction(function (): void {
            DB::unprepared(<<<'SQL'
                LOCK TABLE apollo_finance_supplier_applications IN ACCESS EXCLUSIVE MODE;
                DO $$ BEGIN
                    IF EXISTS (SELECT 1 FROM apollo_finance_supplier_applications a
                        JOIN apollo_finance_supplier_invoices i ON (i.operator_id, i.id) = (a.operator_id, a.invoice_id)
                        WHERE a.approval_id IS NULL AND a.actor_user_id = i.registered_by_user_id) THEN
                        RAISE EXCEPTION 'Cannot roll back: invoices settled by the person who registered them exist';
                    END IF;
                END $$;
                SQL);
            $this->swap(self::SAME, self::SEPARATE);
        });
    }

    /** Changes one condition of the check and leaves the rest of the function as it is. */
    private function swap(string $from, string $to): void
    {
        $definition = DB::selectOne("SELECT pg_get_functiondef('apollo_finance_check_supplier_application()'::regprocedure) AS source")->source;
        if (substr_count($definition, $from) !== 1) {
            throw new RuntimeException('Unexpected definition of the supplier application check.');
        }
        DB::unprepared(str_replace($from, $to, $definition));
    }
};
