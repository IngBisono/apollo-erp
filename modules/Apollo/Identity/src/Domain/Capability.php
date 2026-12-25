<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

enum Capability: string
{
    case ReservationsView = 'reservations.view';
    case ReservationsWrite = 'reservations.write';
    case ReservationsCancel = 'reservations.cancel';
    case ReservationsSuspend = 'reservations.suspend';
    case ReservationsCollectPayment = 'reservations.collect_payment';
    case ReservationsVoucherSettings = 'reservations.voucher_settings';
    case OperationsView = 'operations.view';
    case OperationsDispatch = 'operations.dispatch';
    case OperationsTransition = 'operations.transition';
    case OperationsCosts = 'operations.costs';
    case SalesView = 'sales.view';
    case SalesWrite = 'sales.write';
    case SalesQuote = 'sales.quote';
    case SalesHandoff = 'sales.handoff';
    case FinanceView = 'finance.view';
    case FinanceInvoice = 'finance.invoice';
    case FinanceReceivable = 'finance.receivable';
    case FinancePayable = 'finance.payable';
    case FinanceTreasury = 'finance.treasury';
    case FinanceRefund = 'finance.refund';
    case AdministrationView = 'administration.view';
    case MembersManage = 'identity.members.manage';
    case ConfigurationManage = 'configuration.manage';
    case AuditView = 'audit.view';
    case ManagerApprove = 'approvals.manager';
    case TechnicalDiagnosticsView = 'technical.diagnostics.view';

    /** Belongs to the whole operator: a branch membership never receives it. */
    public function isOperatorWide(): bool
    {
        return $this === self::ReservationsVoucherSettings;
    }
}
