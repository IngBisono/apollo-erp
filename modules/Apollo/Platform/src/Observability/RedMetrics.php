<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use InvalidArgumentException;

final class RedMetrics
{
    public const BUCKETS = [50, 100, 250, 500, 1000, 2500, 5000];

    public const ROUTES = ['session_show', 'session_login', 'session_logout', 'session_revoke',
        'mfa_enroll', 'mfa_confirm', 'password_request', 'password_reset', 'identity_show',
        'identity_context', 'identity_area', 'membership_create', 'membership_directory',
        'membership_history', 'membership_revise', 'user_invite', 'security_events', 'catalog', 'other', 'queue'];

    public static function route(string $path, string $method = 'GET'): string
    {
        // Never retain URLs, identifiers, query strings or dynamically named routes.
        $routes = [
            'GET session'                   => 'session_show', 'POST session/login' => 'session_login',
            'POST session/logout'           => 'session_logout', 'POST session/revoke-others' => 'session_revoke',
            'POST session/mfa/enroll'       => 'mfa_enroll', 'POST session/mfa/confirm' => 'mfa_confirm',
            'POST session/password/request' => 'password_request', 'POST session/password/reset' => 'password_reset',
            'GET identity'                  => 'identity_show', 'GET identity/context' => 'identity_context',
            'POST identity/memberships'     => 'membership_create', 'GET identity/memberships' => 'membership_directory',
            'POST identity/users/invite'    => 'user_invite', 'GET identity/security-events' => 'security_events',
        ];
        $relative = preg_replace('~\Aapi/apollo/v1/~', '', $path);
        $key = $method.' '.rtrim($relative, '/');
        if (isset($routes[$key])) {
            return $routes[$key];
        }
        if ($key === 'GET rates/transfers/options'
            || $key === 'GET rates/excursions/options'
            || $key === 'GET reservations/representatives'
            || $key === 'GET operations/suppliers') {
            return 'catalog';
        }
        // The rolling metrics file has a fixed size budget across all labels.
        $catalog = '(?:catalog/(?:zones|places)|parties/(?:agencies/[^/]+/contacts|agencies|suppliers)|rates/(?:supplier-)?(?:transfers|excursions)|reservations)';
        $catalogPath = match ($method) {
            'GET'   => $catalog.'(?:/[^/]+(?:/(?:history|voucher))?)?|reservations/(?:calendar/[^/]+|[^/]+/operational-status|[^/]+/voucher/issues/[^/]+/pdf)|operations/services(?:/[^/]+(?:/(?:events|costs|cost-options))?)?|operations/service-costs|operations/(?:drivers|vehicles)(?:/[^/]+(?:/history)?)?|operations/missions/[^/]+/resources|operations/unplanned-services(?:/[^/]+/regularization-events)?|finance/exchange-rates(?:/[^/]+(?:/history)?)?|finance/entries(?:/[^/]+)?|finance/(?:trial-balance|income-statement|balance-sheet|cash-flow)|finance/periods(?:/[^/]+/history)?|finance/approvals|finance/billable-services|finance/invoices(?:/[^/]+)?|finance/credit-notes(?:/[^/]+)?|finance/receipts(?:/[^/]+)?|finance/(?:receipt-branches|direct-sales|reservations|receipt-applications|supplier-applications|invoice-balances|customer-statement|receivables-aging|treasury-boxes|treasury-movements)|finance/payment-terms(?:/history)?|finance/(?:deposits|expenses|cash-closings|bank-reconciliations)(?:/[^/]+)?|finance/bank-reconciliations/[^/]+/movements|finance/supplier-payments(?:/[^/]+)?|finance/approvals/[^/]+/supplier-applications|finance/payable-services|finance/supplier-invoices(?:/[^/]+)?|finance/supplier-invoice-balances|finance/payables-aging|finance/supplier-statement',
            'POST'  => $catalog.'|reservations/voucher-settings|reservations/[^/]+/(?:suspend|reactivate|cancel|restore|voucher/issues)|operations/services/[^/]+/costs|operations/missions/[^/]+/(?:assignment|transitions|route-review|no-show)|operations/(?:drivers|vehicles)|operations/unplanned-services(?:/[^/]+/regularization)?|finance/exchange-rates(?:/[^/]+/approval)?|finance/entries/export|finance/periods(?:/[^/]+/(?:closure|reopening))?|finance/approvals/[^/]+/decision|finance/invoices(?:/preview|/[^/]+/pdf)?|finance/credit-notes(?:/[^/]+/pdf)?|finance/receipts(?:/[^/]+/(?:reversal|applications|pdf))?|finance/(?:receipt|supplier)-applications/[^/]+/release|finance/payment-terms|finance/deposits(?:/[^/]+/reversal)?|finance/expenses(?:/[^/]+/void)?|finance/cash-closings(?:/[^/]+/(?:difference|reopening))?|finance/bank-reconciliations(?:/[^/]+/(?:closure|discard|reopening))?|finance/supplier-invoices(?:/[^/]+/void)?|finance/supplier-payments(?:/[^/]+/(?:reversal|applications))?',
            'PATCH' => $catalog.'/[^/]+|operations/(?:drivers|vehicles)/[^/]+|finance/(?:exchange-rates|bank-reconciliations)/[^/]+',
            default => null,
        };
        $trimmed = rtrim($relative, '/');
        if ($catalogPath !== null && ! in_array($trimmed, ['rates/transfers/options', 'rates/excursions/options', 'reservations/representatives', 'operations/suppliers'], true) &&
            preg_match('~\A(?:'.$catalogPath.')\z~', $trimmed)) {
            return 'catalog';
        }
        $excursionsPath = match ($method) {
            'GET'   => 'excursions(?:/[^/]+(?:/(?:history|availability|pickup|pickups(?:/[^/]+(?:/history)?)?))?)?',
            'POST'  => 'excursions(?:/[^/]+/pickups)?',
            'PATCH' => 'excursions/[^/]+(?:/pickups/[^/]+)?',
            default => null,
        };
        if ($excursionsPath !== null && preg_match('~\A'.$excursionsPath.'\z~', $trimmed) === 1) {
            return 'catalog';
        }
        foreach (['GET identity/areas/[^/]+'         => 'identity_area',
            'GET identity/memberships/[^/]+/history' => 'membership_history',
            'PATCH identity/memberships/[^/]+'       => 'membership_revise'] as $pattern => $label) {
            if (preg_match('~\A'.$pattern.'\z~', $key) === 1) {
                return $label;
            }
        }

        return 'other';
    }

    public static function sample(string $route, int $status, float $milliseconds): array
    {
        if (! in_array($route, self::ROUTES, true) || $status < 100 || $status > 599 ||
            ! is_finite($milliseconds) || $milliseconds < 0) {
            throw new InvalidArgumentException('Invalid metric sample.');
        }
        $histogram = [];
        foreach (self::BUCKETS as $bucket) {
            $histogram[(string) $bucket] = $milliseconds <= $bucket ? 1 : 0;
        }

        return ['route' => $route, 'requests' => 1, 'errors' => $status >= 500 ? 1 : 0,
            'histogram' => $histogram, 'over_5000' => $milliseconds > 5000 ? 1 : 0];
    }
}
