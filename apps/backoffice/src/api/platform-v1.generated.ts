/** Generated from platform-v1.openapi.json by openapi-typescript 7.13.0. Do not edit. */
export interface paths {
    readonly "/api/apollo/v1/finance/periods": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the accounting months
         * @description Requires finance.view. Months of the operator, newest first, up to 25 items per page. A month that is not listed was never opened and admits no entries.
         */
        readonly get: operations["listFinancePeriods"];
        readonly put?: never;
        /**
         * Open an accounting month
         * @description Requires finance.treasury in a membership without branch. Entries are only posted in an open month. A month already opened is a conflict, also when it is closed. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["openFinancePeriod"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/periods/{id}/closure": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Close an accounting month
         * @description Requires finance.treasury in a membership without branch. It waits for the entries being posted at that moment and refuses the later ones. An identical retry returns the original result.
         */
        readonly post: operations["closeFinancePeriod"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/periods/{id}/reopening": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to reopen a closed month
         * @description Requires finance.treasury in a membership without branch. The month stays closed until a different person approves the request. A second request while one is pending is a conflict. An identical retry returns the original result.
         */
        readonly post: operations["requestFinancePeriodReopening"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/periods/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List the changes of an accounting month
         * @description Requires finance.view. Append-only changes, newest first, up to 25 items per page.
         */
        readonly get: operations["getFinancePeriodHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/approvals": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the requests for a second person
         * @description Requires finance.view. Requests of the operator, newest first, up to 25 items per page.
         */
        readonly get: operations["listFinanceApprovals"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/approvals/{id}/decision": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Approve or reject the request of another person
         * @description Requires finance.refund or approvals.manager in a membership without branch. The requester gets 403, also from another membership. Approving executes the action in the same transaction; if its subject changed, the request stays pending and the answer is a conflict. An identical retry returns the original result.
         */
        readonly post: operations["decideFinanceApproval"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/billable-services": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the services of a fortnight still to be invoiced
         * @description Requires finance.view. Every route of a transfer and every excursion provided in the fortnight and not invoiced, by date, up to 25 items per page. The ones that cannot be invoiced carry the reason. A member of one branch only sees its own.
         */
        readonly get: operations["listFinanceBillableServices"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/invoices/preview": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Show an invoice before issuing it
         * @description Requires finance.invoice. It saves nothing. Send the fortnight of an agency or the chosen services. It lists what stays out and what prevents issuing it.
         */
        readonly post: operations["previewFinanceInvoice"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/invoices": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the issued invoices
         * @description Requires finance.view. Newest first, up to 25 items per page. A member of one branch only sees the invoices whose services all belong to it.
         */
        readonly get: operations["listFinanceInvoices"];
        readonly put?: never;
        /**
         * Issue the invoice of a preview
         * @description Requires finance.invoice. It takes the same selection as the preview and its fingerprint; if anything changed since then the answer is a conflict and nothing is saved. The invoice and its ledger entry are saved together, and a service is invoiced only once. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["issueFinanceInvoice"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/invoices/exceptions": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the invoiced services that changed afterwards
         * @description Requires finance.view. What was invoiced next to what the reservation says today, up to 25 items per page. The invoice does not change.
         */
        readonly get: operations["listFinanceInvoiceExceptions"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/invoices/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read an issued invoice
         * @description Requires finance.view. Another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceInvoice"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/credit-notes": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the credit notes and their requests
         * @description Requires finance.view. Newest request first, up to 25 items per page. A member of one branch only sees the ones of the invoices it sees.
         */
        readonly get: operations["listFinanceCreditNotes"];
        readonly put?: never;
        /**
         * Ask to credit lines of an invoice or to void it
         * @description Requires finance.invoice. Nothing changes until a different person approves it through the decision of its approval_id. Then the note is issued with the reverse entry at the rate of the invoice, and its services can be invoiced again. A line already credited is a conflict. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceCreditNote"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/credit-notes/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a credit note or its request
         * @description Requires finance.view. What the second person reads before deciding. Another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceCreditNote"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receipt-branches": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the branches that can receive money
         * @description Requires finance.view. The ones with a cash box and a bank in every currency, by identifier. A member of one branch only sees its own.
         */
        readonly get: operations["listFinanceReceiptBranches"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/direct-sales": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Find the direct sale that a customer pays
         * @description Requires finance.treasury. Exact reservation code, in any status: whatever it finds is accepted when registering a receipt. A missing code, one of an agency, of another branch or of another operator return the same 404. It never returns contact details.
         */
        readonly get: operations["findFinanceDirectSale"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receipts": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the money received
         * @description Requires finance.view. Newest first, up to 25 items per page. A member of one branch only sees the ones of its boxes and banks.
         */
        readonly get: operations["listFinanceReceipts"];
        readonly put?: never;
        /**
         * Register money received from a customer
         * @description Requires finance.treasury. The money enters the cash box or the bank of the branch and is owed to the customer as an advance until it is applied. Nothing is applied on its own. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["registerFinanceReceipt"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receipts/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a receipt
         * @description Requires finance.view. Includes its reversal, pending or issued. Another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceReceipt"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receipts/{id}/pdf": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Download a receipt as PDF
         * @description Requires finance.view. A member of one branch only downloads receipts of its own branch; another branch's or operator's id returns the same 404 as a missing one. The first download fixes the company details and the logo; every later download returns the same bytes until the receipt is reversed, when the next download fixes a second version marked as reversed without printing the internal reason. Never lists applied invoices. Each request is recorded with its actor and instant; an identical retry is recorded once and returns the version it took. The file name only carries the receipt entry number.
         */
        readonly post: operations["downloadFinanceReceipt"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receipts/{id}/reversal": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to reverse a receipt
         * @description Requires finance.treasury. Nothing changes until a different person approves it through the decision of the returned request. Then another entry compensates the receipt at its own rate; the receipt is never deleted. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceReceiptReversal"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receipts/{id}/applications": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Apply a receipt to an invoice
         * @description Requires finance.receivable. The invoice must be of the same customer and currency. In dollars, the difference between the rate of the receipt and the one of the invoice is posted as an exchange difference. A receipt that waits for the decision of its reversal cannot be applied. An identical retry returns the original result.
         */
        readonly post: operations["applyFinanceReceipt"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receipt-applications": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the applications of a receipt or of an invoice
         * @description Requires finance.view and exactly one of receipt_id and invoice_id. Newest first, up to 25 items per page.
         */
        readonly get: operations["listFinanceReceiptApplications"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receipt-applications/{id}/release": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to undo an application
         * @description Requires finance.receivable. Nothing changes until a different person approves it through the decision of the returned request. Then the invoice is owed again and the money returns to the advance of the customer. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceApplicationRelease"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/invoice-balances": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the balance of every invoice
         * @description Requires finance.view. A member of one branch only gets what its invoices and receipts say. Newest first, up to 25 items per page.
         */
        readonly get: operations["listFinanceInvoiceBalances"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/customer-statement": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the statement of a customer in one currency
         * @description Requires finance.view. A member of one branch only gets what its invoices and receipts say. Exactly one of agency_id and reservation_id. The summary covers every date; the movements, the chosen ones. Newest first, up to 25 items per page.
         */
        readonly get: operations["getFinanceCustomerStatement"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/receivables-aging": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the open balances by age
         * @description Requires finance.view. A member of one branch only gets what its invoices and receipts say. By days past due date today in America/Santo_Domingo. The largest balance first, up to 25 items per page.
         */
        readonly get: operations["getFinanceReceivablesAging"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/payment-terms": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the payment terms of the operator
         * @description Requires finance.view. Returns the current general term and per-agency overrides. Revision 0 means no payment terms were saved yet.
         */
        readonly get: operations["getFinancePaymentTerms"];
        readonly put?: never;
        /**
         * Save a new revision of the payment terms
         * @description Requires finance.receivable in a membership without branch. Replaces the general term and per-agency overrides, appending an immutable revision with actor and instant. Replay with identical actor and intent returns the recorded revision. Removing an agency returns it to the general term. Deactivated agencies cannot be added or changed.
         */
        readonly post: operations["saveFinancePaymentTerms"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/payment-terms/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the revisions of the payment terms
         * @description Requires finance.view. Returns every saved revision newest first, up to 25 items per page, with its previous one and the visible actor name.
         */
        readonly get: operations["getFinancePaymentTermsHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/credit-notes/{id}/pdf": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Download an approved credit note as PDF
         * @description Requires finance.view. Only an approved note has a document: a pending or rejected request is a conflict. The first download fixes it and every later one returns the same bytes. It never prints the reason nor who asked for it or decided it. Approving a note also gives its invoice one more PDF, which the next download of the invoice returns with the credited amount, or marked as voided when nothing is left; the earlier ones are kept. Each request is recorded with its actor and instant. An identical retry is recorded once. Another operator's id returns the same 404 as a missing one. The file name only carries the number of the note.
         */
        readonly post: operations["downloadFinanceCreditNote"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/invoices/{id}/pdf": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Download an issued invoice as PDF
         * @description Requires finance.view. The first download fixes the company details and the logo; every later one returns the same bytes, even after the voucher settings change. Each request is recorded with its actor and instant. An identical retry is recorded once. Another operator's id returns the same 404 as a missing one. The file name only carries the invoice number.
         */
        readonly post: operations["downloadFinanceInvoice"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/exchange-rates": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the daily dollar rates
         * @description Requires finance.view. Rates of the operator, newest day first, up to 25 items per page.
         */
        readonly get: operations["listFinanceExchangeRates"];
        readonly put?: never;
        /**
         * Propose the dollar rate of a day
         * @description Requires finance.treasury in a membership without branch. There is one rate per day; another proposal for the same day is a conflict. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["proposeFinanceExchangeRate"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/exchange-rates/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read the dollar rate of a day
         * @description Requires finance.view. Another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceExchangeRate"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Correct a rate that no entry has used
         * @description Requires finance.treasury in a membership without branch. The rate returns to proposed and needs approval again. A rate already used by an entry is a conflict. An identical retry returns the original result.
         */
        readonly patch: operations["reviseFinanceExchangeRate"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/exchange-rates/{id}/approval": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Approve the dollar rate of a day
         * @description Requires finance.treasury in a membership without branch. Only an approved rate can value an entry of its day. An identical retry returns the original result.
         */
        readonly post: operations["approveFinanceExchangeRate"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/exchange-rates/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List the changes of a daily rate
         * @description Requires finance.view. Append-only changes, newest first, up to 25 items per page.
         */
        readonly get: operations["getFinanceExchangeRateHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/deposits": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the cash taken to the bank
         * @description Requires finance.view. Newest first, up to 25 items per page. A member of one branch only sees its own.
         */
        readonly get: operations["listFinanceDeposits"];
        readonly put?: never;
        /**
         * Take cash to the bank
         * @description Requires finance.treasury. One entry moves the amount from the cash box to the bank of the same branch and currency. It cannot exceed what the box had on that day, nor what was left on any later day. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["registerFinanceDeposit"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/deposits/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a deposit
         * @description Requires finance.view. Includes the last request to reverse it. Another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceDeposit"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/deposits/{id}/reversal": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to reverse a deposit
         * @description Requires finance.treasury. Nothing changes until a different person approves it through the decision of the returned request. Then another entry of that day returns the money to the cash box; the deposit is never deleted. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceDepositReversal"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/reservations": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Find a reservation to link to an expense
         * @description Requires finance.treasury. Exact reservation code, in any status, whether direct sale or agency. A missing code, or one of another branch or operator, returns the same 404. Never returns contact details, suppliers or costs.
         */
        readonly get: operations["findFinanceExpenseReservation"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/expenses": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the registered expenses
         * @description Requires finance.view. Newest expense date first, up to 25 items per page. A member of one branch only sees its own.
         */
        readonly get: operations["listFinanceExpenses"];
        readonly put?: never;
        /**
         * Register a branch expense
         * @description Requires finance.treasury. Posts immediately in the journal of the cash box or bank of the branch, debiting the category expense account and crediting the box. Requires either merchant and receipt_number or no_receipt_reason, never both. Category other requires description. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["registerFinanceExpense"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/expenses/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read an expense
         * @description Requires finance.view. Includes the last request to void it. Another operator's id, or another branch's for a branch member, returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceExpense"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/expenses/{id}/void": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to void an expense
         * @description Requires finance.treasury. Nothing changes until a different person approves it through the decision of the returned request. Then a compensating entry returns the money to the box and frees the receipt number; the expense is never deleted. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceExpenseVoid"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/cash-closings": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the cash closings
         * @description Requires finance.view. Newest first, up to 25 items per page. A member of one branch only sees its own. A reopened closing stays in the list.
         */
        readonly get: operations["listFinanceCashClosings"];
        readonly put?: never;
        /**
         * Close a day of a cash box with what was counted
         * @description Requires finance.treasury. The answer is the first time that the expected amount is told. The count covers everything up to that day, so no entry reaches that day or an earlier one afterwards. A valid count is always saved, whether it matches or not, and counting again needs a reopening that a different person approves. A difference is not posted on its own: it stays unexplained until somebody gives its reason. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["closeFinanceCashBox"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/cash-closings/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a cash closing
         * @description Requires finance.view. Includes the entry of its difference and the last request to reopen it. Another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceCashClosing"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/cash-closings/{id}/difference": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Explain the difference of a cash closing
         * @description Requires finance.treasury. The reason goes to a different person, who decides whether the entry of the difference is posted on the counted day. Only the last closing of the box admits it, with one request at a time; after a rejection it can be explained again. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceCashAdjustment"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/cash-closings/{id}/reopening": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to reopen a closed day of a cash box
         * @description Requires finance.treasury. Only the last closing of the box admits it. The day stays closed until a different person approves the request. The closing is kept, and the day is counted again in another one. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceCashReopening"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/treasury-boxes": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Balance of every cash box and bank
         * @description Requires finance.view. By branch, cash boxes first. A cash box only tells the balance of its last closed day, so whoever counts it does not know what is expected. A member of one branch only sees its own.
         */
        readonly get: operations["listFinanceTreasuryBoxes"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/treasury-movements": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * What moved a cash box or a bank
         * @description Requires finance.view. Newest first, up to 25 items per page. A cash box only tells its movements until its last closed day that has not been reopened, and none when it has no closed day, so whoever counts it does not know what is expected. The date filters never go beyond that day. A bank tells all of them. A member of one branch asking for another gets 403.
         */
        readonly get: operations["listFinanceTreasuryMovements"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/payable-services": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List what the suppliers did and nobody has invoiced
         * @description Requires finance.view. Services performed or ended as a no-show in the period that are in no standing invoice, by date, up to 25 items per page. The ones without an agreed cost carry the reason. A member of one branch only sees its own.
         */
        readonly get: operations["listFinancePayableServices"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-payments/{id}/applications": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Apply a payment to an invoice
         * @description Requires finance.treasury. Applies an already approved advance immediately to a registered invoice of the same supplier and currency, using both historical rates. The posting date is today in Santo Domingo or the later document date. Identical retries return the original result.
         */
        readonly post: operations["applyFinanceSupplierAdvance"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-applications": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the applications of a payment or of an invoice
         * @description Requires finance.view and exactly one of payment_id and invoice_id. Newest first, up to 25 items per page.
         */
        readonly get: operations["listFinanceSupplierApplications"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-applications/{id}/release": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to undo an application
         * @description Requires finance.treasury. Nothing changes until a different person approves it through the decision of the returned request. Then the invoice is owed again and the money returns to the advance of the supplier. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceSupplierApplicationRelease"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-payments": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List payments to suppliers
         * @description Requires finance.view. Newest payment dates first. A branch sees only its own payments without allocations outside it.
         */
        readonly get: operations["listFinanceSupplierPayments"];
        readonly put?: never;
        /**
         * Record a supplier payment for approval
         * @description Requires finance.treasury. Records a payment already made. Another person must approve before any entry or application is made. The operation id becomes the payment id. An identical retry returns the original proposal.
         */
        readonly post: operations["registerFinanceSupplierPayment"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-payments/pending-cash": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Check for pending payments before counting cash
         * @description Requires finance.view. Indicates only whether a supplier cash payment awaits approval in this box on or before the closing day.
         */
        readonly get: operations["getFinancePendingCashPayments"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-payments/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a supplier payment and its allocations
         * @description Requires finance.view. Proposed allocations show the amount settled before registration and the entries of each application and withdrawal when posted.
         */
        readonly get: operations["getFinanceSupplierPayment"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-payments/{id}/reversal": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Request a supplier payment reversal
         * @description Requires finance.treasury. A different person approves withdrawal of all current applications and reversal at the original payment rate. This does not send money.
         */
        readonly post: operations["requestFinanceSupplierPaymentReversal"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/approvals/{id}/supplier-applications": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read the applications affected by a decision
         * @description Requires operator-wide finance.view. The approval id identifies a supplier invoice void or payment reversal. Returns its frozen list even after the decision.
         */
        readonly get: operations["getFinanceSupplierApplications"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-invoices": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the supplier invoices
         * @description Requires finance.view. Newest first, up to 25 items per page. A member of one branch only sees the ones whose services are all of it.
         */
        readonly get: operations["listFinanceSupplierInvoices"];
        readonly put?: never;
        /**
         * Register what a supplier charges
         * @description Requires finance.payable. Each service is compared with what was agreed and both amounts are kept. When they match, the debt is posted at once; otherwise, or without a document, nothing is owed until a different person approves it through the decision of its approval_id. A service is never in two standing invoices, nor a number twice in one supplier. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["registerFinanceSupplierInvoice"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-invoices/exceptions": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the invoiced services that Operations changed
         * @description Requires finance.view. Services of the period in a standing invoice whose cost, supplier, day or execution is not the one that was invoiced, or that were withdrawn. The invoice does not change and Operations is not blocked: a person decides what to do.
         */
        readonly get: operations["listFinanceSupplierInvoiceExceptions"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-invoices/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a supplier invoice
         * @description Requires finance.view. What the second person reads before deciding: every service with both amounts and what changed since. Another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceSupplierInvoice"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-invoices/{id}/void": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to void a supplier invoice
         * @description Requires finance.payable. Nothing changes until a different person approves it through the decision of the returned request. Then a reverse entry takes back the debt at the rate of the invoice, and its services and its number are free again. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceSupplierInvoiceVoid"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-invoice-balances": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the balance of every registered supplier invoice
         * @description Requires finance.view. Only posted, non-voided supplier invoices appear. A member of one branch only gets its own branch invoices, never joint ones or those of other branches. The balance ignores pending payment proposals, which are shown apart in pending_amount. Newest first, up to 25 items per page.
         */
        readonly get: operations["listFinanceSupplierInvoiceBalances"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/payables-aging": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the open supplier balances by age
         * @description Requires finance.view. A member of one branch only gets its own branch invoices, never joint ones or those of other branches. By days since the date of each invoice: no due date is agreed yet. The largest balance first, up to 25 items per page.
         */
        readonly get: operations["getFinancePayablesAging"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/supplier-statement": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the statement of a supplier in one currency
         * @description Requires finance.view. A member of one branch only sees its own branch invoices and its own non-cross-branch payments. The summary covers every date; the movements, the chosen ones. Open debt and remaining advance stay separate without netting. Newest first, up to 25 items per page.
         */
        readonly get: operations["getFinanceSupplierStatement"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/bank-reconciliations": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the bank reconciliations
         * @description Requires finance.view. Newest statement first, up to 25 items per page. A member of one branch only sees its own.
         */
        readonly get: operations["listFinanceBankReconciliations"];
        readonly put?: never;
        /**
         * Start comparing a bank with its statement
         * @description Requires finance.treasury. Each bank has one open at a time. It starts with every movement in transit and with the items of the last closed one, because nobody has posted them. The operation id becomes the record id. An identical retry returns the original result.
         */
        readonly post: operations["openFinanceBankReconciliation"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/bank-reconciliations/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a bank reconciliation
         * @description Requires finance.view. Includes the last request to reopen it. Another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getFinanceBankReconciliation"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Mark what appears in the statement
         * @description Requires finance.treasury. Only while it is open. A movement can be marked when it is of that bank, not later than the statement and in no closed reconciliation. Marking never changes the ledger. An identical retry returns the original result.
         */
        readonly patch: operations["reviseFinanceBankReconciliation"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/bank-reconciliations/{id}/movements": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Movements of a bank reconciliation
         * @description Requires finance.view. Newest first, up to 25 items per page.
         */
        readonly get: operations["listFinanceBankReconciliationMovements"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/bank-reconciliations/{id}/closure": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Close a bank reconciliation
         * @description Requires finance.treasury. Only when unexplained_amount is 0.00; otherwise it stays open. Its figures are kept as they are. An identical retry returns the original result.
         */
        readonly post: operations["closeFinanceBankReconciliation"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/bank-reconciliations/{id}/discard": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Discard an open bank reconciliation
         * @description Requires finance.treasury. It stays in the list without effect and the bank can start another. An identical retry returns the original result.
         */
        readonly post: operations["discardFinanceBankReconciliation"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/bank-reconciliations/{id}/reopening": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Ask to reopen a closed bank reconciliation
         * @description Requires finance.treasury. Only the last closed one of the bank, and while the bank has no other open. It stays closed until a different person approves the request; the log keeps how it was closed. An identical retry returns the original result.
         */
        readonly post: operations["requestFinanceBankReopening"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/entries": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the posted ledger entries
         * @description Requires finance.view. Entries posted by Apollo in the AureusERP ledger, newest first, up to 25 items per page. A membership with a branch only reads the entries of that branch. Internal record without fiscal value.
         */
        readonly get: operations["listFinanceEntries"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/entries/export": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Export posted ledger lines as CSV
         * @description Requires finance.view. A member of one branch only exports lines of that branch. Mandatory from and to dates (at most 366 days, from not after to) and optional journal role. Returns UTF-8 CSV with BOM (RFC 4180, Spanish headers, decimal dot without thousands separator) ordered by entry date, number and line, neutralizing spreadsheet formulas on text cells while keeping negative amounts numeric. Never stores the file. Records who exported, the filters used and the line count without recording descriptions; an identical retry is recorded once and rebuilds the file from the current ledger, so it can include entries posted since. Rejects exports exceeding the line limit with 409 export_too_large so a truncated file is never delivered.
         */
        readonly post: operations["exportFinanceEntries"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/entries/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a posted ledger entry
         * @description Requires finance.view. An entry of another operator, or of another branch for a membership with a branch, returns the same 404 as a missing one. Posted entries never change.
         */
        readonly get: operations["getFinanceEntry"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/trial-balance": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the trial balance in pesos
         * @description Requires finance.view. Counts only sealed Apollo entries (apollo_finance_entries); a membership with a branch sees only entries of that branch. Mandatory from and to dates (from not after to). One row per account with movements or balance up to to, ordered by code. All amounts are in pesos (DOP), the currency in which the ledger balances. Balances are signed: positive for debit (deudor) and negative for credit (acreedor). Opening balance sums everything strictly before from, including income and cost accounts because there is no annual closing yet. Server verifies total debits equal total credits (and opening/closing totals are zero) and exposes balanced=false if not.
         */
        readonly get: operations["getFinanceTrialBalance"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/income-statement": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the income statement in pesos
         * @description Requires finance.view. Counts only sealed Apollo entries (apollo_finance_entries) between mandatory from and to dates (from not after to); a membership with a branch sees only entries of that branch. All amounts are in pesos (DOP). Sections follow accounts_accounts.account_type: income (income, positive on credit), direct_cost (expense_direct_cost, positive on debit and subtracted in gross_profit), other_expenses (expense and expense_depreciation, positive on debit and subtracted in net_income), and other_income (income_other such as exchange and cash differences, positive on credit and added in net_income). A section with a contrary balance appears negative. Accounts whose account_type does not fit balance sheet or income statement sections (such as off_balance) are surfaced in unclassified (debit minus credit) rather than discarded.
         */
        readonly get: operations["getFinanceIncomeStatement"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/balance-sheet": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the balance sheet in pesos
         * @description Requires finance.view. Counts only sealed Apollo entries (apollo_finance_entries) up to mandatory as_of; a membership with a branch sees only entries of that branch. All amounts are in pesos (DOP). Sections follow accounts_accounts.account_type: assets (asset_* types, positive on debit), liabilities (liability_* types, positive on credit), and equity (equity and equity_unaffected, positive on credit). Because there is no annual closing yet, accumulated_result sums all income and expense accounts up to as_of (credit minus debit) inside equity as a calculated line rather than a ledger account. Server verifies assets equals liabilities plus equity and exposes balanced=false if not. Accounts whose account_type does not fit any section (such as off_balance) are surfaced in unclassified (debit minus credit) rather than discarded.
         */
        readonly get: operations["getFinanceBalanceSheet"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/finance/cash-flow": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the accounting cash flow statement
         * @description Requires finance.view. Counts only sealed Apollo entries (apollo_finance_entries) between mandatory from and to dates (from not after to). A membership limited to a branch sees only that branch and receives 403 when requesting another branch_id; an operator-wide membership may pass an optional branch_id. Reports per cash box and bank in each box's own currency plus DOP book-value totals (without re-converting at today's rate), grouped by counterpart reason (customer_receipts, supplier_payments, expenses, cash_differences, other). Internal transfers between own cash boxes and banks are separated into transfers and sum to zero. Reversals subtract from the original movement's reason on the reversal date. Server verifies opening + inflows - outflows = closing, transfers = 0, and closing_balance matches cash accounts on the balance sheet at to, exposing balanced=false if not.
         */
        readonly get: operations["getFinanceCashFlow"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/excursions": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List excursions
         * @description Requires a current operator membership with reservations.view, operations.view, sales.view, finance.view or configuration.manage. Sorted by normalized name and id, up to 50 per page. Internal supplier identifiers and names are omitted unless the actor can read internal suppliers.
         */
        readonly get: operations["listExcursions"];
        readonly put?: never;
        /**
         * Create an excursion
         * @description Requires configuration.manage. Replay with the same actor and operation intent returns the original snapshot. Creating with an already used excursion id returns a generic 409 conflict without exposing details of the existing excursion.
         */
        readonly post: operations["createExcursion"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/excursions/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read an excursion
         * @description Requires reservations.view, operations.view, sales.view, finance.view or configuration.manage. Internal supplier fields are omitted unless the actor can read internal suppliers.
         */
        readonly get: operations["getExcursion"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise an excursion
         * @description Requires configuration.manage and explicit canonical fields. Omitted existing shifts are deactivated rather than deleted. Replay with identical actor and intent returns the recorded snapshot.
         */
        readonly patch: operations["reviseExcursion"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/excursions/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List excursion audit changes
         * @description Requires catalog read permissions. Returns recorded before and after snapshots (excluding internal supplier_ids when actor lacks supplier visibility) and visible actor_name.
         */
        readonly get: operations["getExcursionHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/excursions/{id}/availability": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Evaluate excursion availability and blocking reasons
         * @description Requires catalog read permissions. Evaluates availability on an America/Santo_Domingo date between 2000-01-01 and 2099-12-31 and returns all blocking reasons and active shifts.
         */
        readonly get: operations["getExcursionAvailability"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/excursions/{id}/pickup": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Resolve most specific active pickup point
         * @description Requires catalog read permissions. Resolves pickup priority shift+supplier, supplier, shift, then general. Rejects with 422 when shift_id does not belong to the excursion or is inactive, and 403 when supplier_id is supplied without internal supplier visibility.
         */
        readonly get: operations["resolveExcursionPickup"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/excursions/{id}/pickups": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List excursion pickup points
         * @description Requires catalog read permissions. Up to 50 per page with batch-resolved place and supplier names. Internal supplier fields are omitted unless authorized.
         */
        readonly get: operations["listExcursionPickups"];
        readonly put?: never;
        /**
         * Create an excursion pickup point
         * @description Requires configuration.manage. Only one active pickup is permitted per (excursion, lodging, shift, supplier) tuple including nulls. Replay with the same actor and intent returns the recorded snapshot.
         */
        readonly post: operations["createExcursionPickup"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/excursions/{id}/pickups/{pickup}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
                /** @description Excursion pickup point visible to the current operator. */
                readonly pickup: components["parameters"]["ExcursionPickupId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read an excursion pickup point
         * @description Requires catalog read permissions. Internal supplier fields are omitted unless authorized.
         */
        readonly get: operations["getExcursionPickup"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise an excursion pickup point
         * @description Requires configuration.manage and explicit canonical fields. Replay with identical actor and intent returns the recorded snapshot.
         */
        readonly patch: operations["reviseExcursionPickup"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/excursions/{id}/pickups/{pickup}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
                /** @description Excursion pickup point visible to the current operator. */
                readonly pickup: components["parameters"]["ExcursionPickupId"];
            };
            readonly cookie?: never;
        };
        /**
         * List excursion pickup audit changes
         * @description Requires catalog read permissions. Returns recorded before and after snapshots (excluding internal supplier_id when unauthorized) and visible actor_name.
         */
        readonly get: operations["getExcursionPickupHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/services": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List daily operational transfer and excursion services
         * @description Requires operations.view. Reservations, sales and finance alone receive 403. Branch-scoped memberships see only their branch; branchless memberships see all operator services. Unplanned services appear on their declared date until regularized and on the date of their reservation afterwards. Daily view for one America/Santo_Domingo business_date, up to 50 per page with derived server-side attention flags and no pricing fields. Transfer mode filters apply to transfer services only. Services withdrawn by route removal, suspension or cancellation are excluded unless closed=true, together with rejected unplanned services and with route missions that an unplanned service performs. closed=true returns only those scheduled for the date when they were withdrawn. sort=time (default) orders by scheduled_at and service id. sort=priority puts first: 1) overdue; 2) starting within 60 minutes with a problem; 3) starting between 60 and 120 minutes with a problem; 4) starting within 60 minutes; 5) starting between 60 and 120 minutes; 6) later or in progress with a problem; 7) other pending or in progress; 8) completed or no-show; then by scheduled_at and service id. A problem is unassigned, route_changed or resource_conflict. Pages of the priority order are consistent for the same as_of. At most one of driver_id, vehicle_id and supplier_id is accepted; an unknown id returns no services, and so does one of another operator. With closed=true, indicator and sort=priority are rejected with 422.
         */
        readonly get: operations["listOperationServices"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/services/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read an operational transfer or excursion service
         * @description Requires operations.view. Branch-scoped memberships receive 404 for services outside their branch. Never includes price, rate, total, commercial condition or customer email.
         */
        readonly get: operations["getOperationService"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/services/{id}/costs": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List the committed supplier costs of a service
         * @description Requires operations.costs. Branch-scoped memberships receive 404 outside their branch. The first entry is the current cost and the rest its append-only history, up to 25 per page. A change of supplier, date, passengers or route adds an entry; a later revision of the rate does not. A service that never had a supplier, or only own fleet, has no entries.
         */
        readonly get: operations["getOperationServiceCosts"];
        readonly put?: never;
        /**
         * Choose the agreed rate that a service costs
         * @description Requires operations.costs. Commits one of the rates of the assigned supplier that fit the service on its date; an amount is never typed. It works in any operational status, completed included, and changes neither the assignment nor that status. expected_revision is the current cost revision, or 0 without history. Replacing a cost that already has an amount requires a reason. A rate that does not fit returns 422. A service that is withdrawn or has no supplier returns 409 invalid_transition. An identical retry returns the entry it recorded.
         */
        readonly post: operations["chooseOperationServiceCost"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/services/{id}/cost-options": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List the agreed rates that fit a service
         * @description Requires operations.costs. Current rates of the assigned supplier for the service on its date. Branch-scoped memberships receive 404 outside their branch. A service that is withdrawn or has no supplier returns 409 invalid_transition.
         */
        readonly get: operations["getOperationServiceCostOptions"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/service-costs": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List supplier services with their current cost
         * @description Requires operations.costs. Services assigned to a supplier between two America/Santo_Domingo dates, both included and up to 92 days, ordered by date and service, up to 50 per page. Withdrawn services and own fleet are excluded. status=none returns the services without an agreed rate; status=unresolved returns rule_pending, ambiguous and none together. Rows never carry the holder, travelers, contact, flight or notes.
         */
        readonly get: operations["listOperationServiceCosts"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/services/{id}/events": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List mission events for an operational service
         * @description Requires operations.view. Branch-scoped memberships receive 404 outside their branch. Append-only audit events with resolved visible actor names and up to 25 items per page.
         */
        readonly get: operations["getOperationServiceEvents"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/unplanned-services": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List go-show and urgent services of any date
         * @description Requires operations.view. Up to 50 per page: unresolved regularizations first, then the oldest scheduled_at first and service id. Includes performed, regularized and rejected services. No person name can be searched. Once regularized, a service is visible in the branch of its reservation.
         */
        readonly get: operations["listOperationUnplannedServices"];
        readonly put?: never;
        /**
         * Record a go-show or urgent transfer
         * @description Requires operations.dispatch. Records a transfer and its unassigned mission without a reservation; it creates no reservation, code or price, and what is declared cannot be edited later. PROVISIONAL policy: scheduled_at from 7 days ago up to 24 hours ahead for go_show or 7 days ahead for agency_urgent, and evidence is optional but must be stated. The operation id becomes the service id. An identical retry changes nothing and returns the current service.
         */
        readonly post: operations["createOperationUnplannedService"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/unplanned-services/{id}/regularization-events": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List the regularization history of an unplanned service
         * @description Requires operations.view. Append-only, newest first, up to 25 per page. The first event is the record of the service with its authorization reason.
         */
        readonly get: operations["getOperationRegularizationEvents"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/unplanned-services/{id}/regularization": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Investigate, regularize or reject an unplanned service
         * @description Requires operations.dispatch. expected_revision is unplanned.regularization.revision. pending and investigating move to any other status except pending; regularized and rejected only return to investigating. regularized needs a transfer route of an active reservation on the same business date (PROVISIONAL), whose own mission is still pending and unassigned: otherwise 409 route_date_mismatch or route_not_linkable. That mission is withdrawn, this service performs the route from then on and the reservation is not modified. Returning from regularized undoes the link and reopens that mission, unless the reservation already withdrew the service. rejected needs a resolution and withdraws a service that never started; returning reopens it unassigned. A started service keeps its execution. An identical retry changes nothing and returns the current service.
         */
        readonly post: operations["regularizeOperationUnplannedService"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/suppliers": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List active suppliers for operational assignment
         * @description Requires operations.dispatch. Returns active operator suppliers offering the requested service (transport by default, or excursion optionally filtered to suppliers authorized for excursion_id) with id and visible name. With mission_id and supplier_id together, previews only that supplier and whether no agreed rate exists. Never returns amounts.
         */
        readonly get: operations["listOperationSuppliers"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/drivers": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List own drivers
         * @description Requires operations.view. Operator-wide list ordered by name, up to 50 items per page. Driver phone and unavailability reason are omitted unless the caller has operations.dispatch.
         */
        readonly get: operations["listOperationDrivers"];
        readonly put?: never;
        /**
         * Create an own driver
         * @description Requires operations.dispatch. The operation id becomes the record id and expected_revision is 0. An identical retry returns the original result.
         */
        readonly post: operations["createOperationDriver"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/drivers/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read an own driver
         * @description Requires operations.view. Operator-wide record; another operator's id returns the same 404 as a missing one. Driver phone and unavailability reason are omitted unless the caller has operations.dispatch.
         */
        readonly get: operations["getOperationDriver"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Edit, deactivate or reactivate an own driver
         * @description Requires operations.dispatch. Replaces the complete record, including its unavailability periods. Past and current assignments keep their driver, vehicle and frozen names.
         */
        readonly patch: operations["reviseOperationDriver"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/drivers/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List the changes of an own driver
         * @description Requires operations.view. Append-only changes, newest first, up to 25 items per page. Driver phone and unavailability reason in before/after are omitted unless the caller has operations.dispatch; when an omitted field changes, restricted_changes flags it without exposing values.
         */
        readonly get: operations["getOperationDriverHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/vehicles": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List own vehicles
         * @description Requires operations.view. Operator-wide list ordered by name, up to 50 items per page.
         */
        readonly get: operations["listOperationVehicles"];
        readonly put?: never;
        /**
         * Create an own vehicle
         * @description Requires operations.dispatch. The operation id becomes the record id and expected_revision is 0. An identical retry returns the original result.
         */
        readonly post: operations["createOperationVehicle"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/vehicles/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read an own vehicle
         * @description Requires operations.view. Operator-wide record; another operator's id returns the same 404 as a missing one.
         */
        readonly get: operations["getOperationVehicle"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Edit, deactivate or reactivate an own vehicle
         * @description Requires operations.dispatch. Replaces the complete record, including its unavailability periods. Past and current assignments keep their driver, vehicle and frozen names.
         */
        readonly patch: operations["reviseOperationVehicle"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/vehicles/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List the changes of an own vehicle
         * @description Requires operations.view. Append-only changes, newest first, up to 25 items per page.
         */
        readonly get: operations["getOperationVehicleHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/missions/{id}/resources": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List drivers and vehicles with their eligibility for a mission
         * @description Requires operations.view. Returns every own driver and vehicle of the operator; the ones that cannot be assigned are marked with their reasons instead of being hidden. The assignment is validated again when it is saved. Excursion missions return 422, and withdrawn, completed or no-show missions 409 invalid_transition.
         */
        readonly get: operations["listOperationMissionResources"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/missions/{id}/assignment": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Assign, reassign or unassign a mission
         * @description Requires operations.dispatch. Transfer missions accept own fleet by id (driver_id and vehicle_id, validated here and with both names frozen in the mission) or an active transport supplier (supplier_id required, driver_name and vehicle_label optional) or explicit null to unassign while pending. Excursion missions accept only active excursion suppliers authorized for the reservation excursion or explicit null to unassign while pending, rejecting own fleet with 422. A new own assignment typed as free text (driver_name and vehicle_label) is rejected with 422; repeating an operation recorded before that rule, with the same operation_id and body, still returns its saved result. Stored typed assignments remain readable and can be started, completed, corrected, removed or replaced. Changing assignment while in_progress requires reason; completed missions reject assignment changes with 409 invalid_transition. By id, an inactive or unavailable resource, a license expired on the service date or a capacity below the passengers returns 409 with its reason code; another open mission of the same driver or vehicle less than 60 minutes away (provisional) returns 409 resource_overlap unless accept_overlap is true and a reason is given.
         */
        readonly post: operations["assignOperationMission"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/missions/{id}/transitions": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Transition mission execution status
         * @description Requires operations.transition for pending->in_progress, in_progress->completed, in_progress->pending and completed->in_progress, or operations.dispatch for reasoned corrections from no_show to pending or in_progress.
         */
        readonly post: operations["transitionOperationMission"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/missions/{id}/route-review": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Acknowledge reservation route change without reassigning
         * @description Requires operations.dispatch. Clears route_changed while preserving existing assignment and execution state. A driver and vehicle assigned by id are validated again with the same rules and conflict codes as an assignment. An assignment typed as free text cannot be kept and returns 422; replace or remove it instead.
         */
        readonly post: operations["reviewOperationMissionRoute"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/operations/missions/{id}/no-show": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Record mission no-show with structured evidence
         * @description Requires operations.dispatch. Marks an assigned pending mission without route_changed or an in_progress mission as no_show with arrival, wait end, 1 to 10 contact attempts (closed channel and result enums) and reason. Does not cancel the reservation or issue a refund.
         */
        readonly post: operations["recordOperationMissionNoShow"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List reservations
         * @description Lists transfers and excursions for the current membership and branch. Date and rate filters use the first transfer route or the excursion service date and rate. Mode filters apply to transfers. Every status is returned by default; status=suspended lists reservations awaiting a new date. Sorted by first route or shift time, then ID. A search needs search_by and search, compares ignoring case and accents, and treats % and _ literally. Origin and destination match any current transfer route; agency, contact and representative names match even when no longer available.
         */
        readonly get: operations["listReservations"];
        readonly put?: never;
        /**
         * Create a reservation
         * @description Requires reservations.write and an explicit reservation type. Excursions require contact, an available date and shift, and an explicit rate choice. Pending is accepted only when no authorized rate is compatible; the chosen rate is frozen in the revision. Replay with the same actor and operation ID returns the recorded snapshot.
         */
        readonly post: operations["createReservation"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/representatives": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List active internal operator representatives
         * @description Requires reservations.write. Returns active internal members of the operator (excluding temporary technical support) with ID and visible name only.
         */
        readonly get: operations["listReservationRepresentatives"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/calendar": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Count reservation services by day
         * @description Requires reservations.view and respects the membership branch. Counts services by America/Santo_Domingo business date for at most 42 days and returns every day of the range. Each current transfer route counts on its own date. Suspended services are counted apart on the date they had when suspended; cancelled services are never counted.
         */
        readonly get: operations["getReservationCalendar"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/calendar/{date}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List reservation services of a day
         * @description Requires reservations.view and respects the membership branch. Returns one entry per service sorted by time. Suspended and, on request, cancelled services appear with the schedule they had when they stopped being active, even if edited later. Rate status is the current one. Never exposes driver, vehicle, supplier or internal reasons.
         */
        readonly get: operations["listReservationCalendarDay"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a transfer reservation
         * @description Requires reservations.view. Branch-scoped memberships receive 404 for reservations outside their branch.
         */
        readonly get: operations["getReservation"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise a reservation
         * @description Requires reservations.write and canonical fields. Type is immutable. Retained transfer routes keep their IDs. Excursions revalidate availability if the product, date, shift or passenger counts change. Keep preserves a frozen rate only while its excursion or route, date, shift or mode, agency and passengers are unchanged. A suspended reservation stays suspended and its changes reach Operations on reactivation. A cancelled reservation is rejected. Replay with identical actor and intent returns the recorded snapshot.
         */
        readonly patch: operations["reviseReservation"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/suspend": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Suspend a reservation
         * @description Requires reservations.suspend. Suspends the whole active reservation without changing its data and withdraws its missions from active operations. Rejected with service_in_progress if any service started or finished. Replay with identical actor and intent returns the recorded snapshot.
         */
        readonly post: operations["suspendReservation"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/reactivate": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Reschedule and reactivate a suspended reservation
         * @description Requires reservations.suspend and reservations.write. Saves the canonical fields and reactivates in one transaction. Places, availability, supplier and rates are validated as new. The date, time, route, excursion or shift must differ from the suspended reservation, and no service date may be past in America/Santo_Domingo. Surviving missions return pending and unassigned.
         */
        readonly post: operations["reactivateReservation"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/cancel": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Cancel a reservation
         * @description Requires reservations.cancel and a reason. Final from active or suspended. Withdraws its missions from active operations. Rejected with service_in_progress if any service started or finished. Replay with identical actor and intent returns the recorded snapshot.
         */
        readonly post: operations["cancelReservation"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/restore": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Restore an earlier revision as a new revision
         * @description Requires reservations.write. Restores commercial and service fields from an earlier revision of the same reservation as a new revision without changing validity or operational state, revalidating places, agencies, contacts, excursions, shifts, suppliers and rates. Retained transfer routes keep their IDs and removed routes are created anew without reopening withdrawn missions. Rejected for cancelled reservations, invalid source revisions or services in progress. Replay with identical actor and intent returns the recorded snapshot.
         */
        readonly post: operations["restoreReservation"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/voucher-settings": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Read the voucher settings of the operator
         * @description Requires reservations.voucher_settings, which only an administrator of the whole operator has. Returns the current company details, guidance texts and logo. Revision 0 means that nothing was saved yet and the values come from the server configuration.
         */
        readonly get: operations["getReservationVoucherSettings"];
        readonly put?: never;
        /**
         * Save a new revision of the voucher settings
         * @description Requires reservations.voucher_settings. Replaces every field and appends a revision with its actor and instant. Later vouchers print it; issued ones never change. Replay with identical actor and intent returns the recorded revision. A new logo is accepted by its content, never by its name, and only its trimmed PNG is kept.
         */
        readonly post: operations["saveReservationVoucherSettings"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/voucher-settings/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List the revisions of the voucher settings
         * @description Requires reservations.voucher_settings. Returns every saved revision, newest first, with its previous one and the visible actor name. The logo is represented by the SHA-256 of its stored image.
         */
        readonly get: operations["getReservationVoucherSettingsHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/voucher": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read external allowlisted voucher projection
         * @description Requires reservations.view. Branch-scoped memberships receive 404 outside their branch. Built strictly by allowlist, with the same content as the PDF. Never includes internal notes, rates, totals, payment terms, suppliers or internal IDs.
         */
        readonly get: operations["getReservationVoucher"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/voucher/issues": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Issue the voucher of the current revision
         * @description Requires reservations.view and an active reservation. Records actor, instant, revision and printed content in an append-only registry. Unchanged content returns its earlier issue; any change creates another. Every request is recorded with its actor. Replay with identical actor and intent always returns the same issue, even after the voucher settings change.
         */
        readonly post: operations["issueReservationVoucher"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/voucher/issues/{issue}/pdf": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
                readonly issue: components["schemas"]["Uuid"];
            };
            readonly cookie?: never;
        };
        /**
         * Download an issued voucher as PDF
         * @description Requires reservations.view and an active reservation. Always returns the document recorded when it was issued, even if the reservation changed later. The file name only carries the reservation code.
         */
        readonly get: operations["downloadReservationVoucher"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/operational-status": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read operational status per service of a reservation
         * @description Requires reservations.view and respects the membership branch (404 outside branch). Returns mission, planning_status and execution_status per transfer route or for the excursion, using none when no mission exists. Never exposes driver, vehicle, supplier, evidence, no-show reason or actor.
         */
        readonly get: operations["getReservationOperationalStatus"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/reservations/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List reservation audit changes
         * @description Requires reservations.view. Branch-scoped memberships receive 404 outside their branch. Returns recorded before and after snapshots and the visible actor name.
         */
        readonly get: operations["getReservationHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/excursions": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List excursion rates
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Operations alone cannot read rates. Sorted by canonical excursion name, then shift, charge unit, normalized unit name, currency, start date and ID. Up to 25 per page. valid_on filters the date interval; active filters the stored state.
         */
        readonly get: operations["listExcursionRates"];
        readonly put?: never;
        /**
         * Create excursion rate
         * @description Requires configuration.manage. Replay with the same actor and operation intent returns the original snapshot. The end date is exclusive. Every field is explicit: null clears an optional value. Two active rates overlap when they share excursion, shift, agency, currency, charge unit, normalized unit name and any date.
         */
        readonly post: operations["createExcursionRate"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/excursions/options": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Find authorized excursion rate options
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Operations alone cannot read rates. Returns active rates of an active excursion and shift, valid on the service date and compatible with the passengers. Compatible agency rates take precedence over general rates (provisional rule pending owner confirmation). Within the same buyer, currency, charge unit and unit name, a rate for the shift takes precedence over one for every shift. An empty list means there is no authorized rate. It does not evaluate availability or select a rate.
         */
        readonly get: operations["getExcursionRateOptions"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/excursions/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read excursion rate
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Operations alone cannot read rates.
         */
        readonly get: operations["getExcursionRate"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise excursion rate
         * @description Requires configuration.manage. Replay with the same actor and operation intent returns the original snapshot. The end date is exclusive. Every field is explicit: null clears an optional value. Two active rates overlap when they share excursion, shift, agency, currency, charge unit, normalized unit name and any date.
         */
        readonly patch: operations["reviseExcursionRate"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/excursions/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List excursion rate changes
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Operations alone cannot read rates. Returns recorded before and after snapshots and the visible actor name.
         */
        readonly get: operations["getExcursionRateHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/transfers": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List transfer rates
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Operations alone cannot read rates. Sorted by canonical origin and zone names, then mode, normalized vehicle, start date and ID. Up to 25 per page. valid_on filters the date interval; active filters the stored state.
         */
        readonly get: operations["listTransferRates"];
        readonly put?: never;
        /**
         * Create transfer rate
         * @description Requires configuration.manage. Replay with the same actor and operation intent returns the original snapshot. The end date is exclusive. child_amount and infant_amount only apply to person rates and are sent together; omitting both leaves them undeclared.
         */
        readonly post: operations["createTransferRate"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/transfers/options": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Find authorized transfer rate options
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Operations alone cannot read rates. Returns active rates valid on the service date and able to carry the passenger total. Compatible agency rates take precedence; otherwise the general rates apply. For departures (direction=departure), only bidirectional rates are eligible. The departure rule is provisional pending owner confirmation. An empty list means rate pending. The result does not select a rate or calculate totals.
         */
        readonly get: operations["getTransferRateOptions"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/transfers/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read transfer rate
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Operations alone cannot read rates.
         */
        readonly get: operations["getTransferRate"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise transfer rate
         * @description Requires configuration.manage. Replay with the same actor and operation intent returns the original snapshot. The end date is exclusive. child_amount and infant_amount only apply to person rates and are sent together; omitting both keeps the stored amounts and null clears them.
         */
        readonly patch: operations["reviseTransferRate"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/transfers/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List transfer rate changes
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Operations alone cannot read rates. Returns recorded before and after snapshots and the visible actor name.
         */
        readonly get: operations["getTransferRateHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/supplier-transfers": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List supplier transfer rates
         * @description Requires a current operator membership with operations.costs or finance.payable. Reservations, Sales and other profiles never read what a supplier charges. Sorted by canonical origin and zone names, then mode, normalized vehicle, start date and ID. Up to 25 per page. valid_on filters the date interval; active filters the stored state.
         */
        readonly get: operations["listSupplierTransferRates"];
        readonly put?: never;
        /**
         * Create supplier transfer rate
         * @description Requires operations.costs; finance.payable can read rates but never agree them. A new or active rate needs an available supplier of the service. Replay with the same actor and operation intent returns the original snapshot. The end date is exclusive. Every field is explicit: null clears an optional value. Two active rates overlap when they share supplier, origin, zone, mode, normalized vehicle and any date, whatever their currency.
         */
        readonly post: operations["createSupplierTransferRate"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/supplier-transfers/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read supplier transfer rate
         * @description Requires a current operator membership with operations.costs or finance.payable. Reservations, Sales and other profiles never read what a supplier charges. Rates remain readable after their supplier is deactivated.
         */
        readonly get: operations["getSupplierTransferRate"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise supplier transfer rate
         * @description Requires operations.costs; finance.payable can read rates but never agree them. A new or active rate needs an available supplier of the service. Replay with the same actor and operation intent returns the original snapshot. The end date is exclusive. Every field is explicit: null clears an optional value. Two active rates overlap when they share supplier, origin, zone, mode, normalized vehicle and any date, whatever their currency. A rate can still be withdrawn once its supplier or service is inactive.
         */
        readonly patch: operations["reviseSupplierTransferRate"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/supplier-transfers/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List supplier transfer rate changes
         * @description Requires a current operator membership with operations.costs or finance.payable. Reservations, Sales and other profiles never read what a supplier charges. Returns recorded before and after snapshots and the visible actor name.
         */
        readonly get: operations["getSupplierTransferRateHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/supplier-excursions": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List supplier excursion rates
         * @description Requires a current operator membership with operations.costs or finance.payable. Reservations, Sales and other profiles never read what a supplier charges. Sorted by canonical excursion name, then shift, charge unit, normalized unit name, currency, start date and ID. Up to 25 per page. valid_on filters the date interval; active filters the stored state.
         */
        readonly get: operations["listSupplierExcursionRates"];
        readonly put?: never;
        /**
         * Create supplier excursion rate
         * @description Requires operations.costs; finance.payable can read rates but never agree them. A new or active rate needs an available supplier of the service. Replay with the same actor and operation intent returns the original snapshot. The end date is exclusive. Every field is explicit: null clears an optional value. Two active rates overlap when they share supplier, excursion, shift, charge unit, normalized unit name and any date, whatever their currency.
         */
        readonly post: operations["createSupplierExcursionRate"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/supplier-excursions/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read supplier excursion rate
         * @description Requires a current operator membership with operations.costs or finance.payable. Reservations, Sales and other profiles never read what a supplier charges. Rates remain readable after their supplier is deactivated.
         */
        readonly get: operations["getSupplierExcursionRate"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise supplier excursion rate
         * @description Requires operations.costs; finance.payable can read rates but never agree them. A new or active rate needs an available supplier of the service. Replay with the same actor and operation intent returns the original snapshot. The end date is exclusive. Every field is explicit: null clears an optional value. Two active rates overlap when they share supplier, excursion, shift, charge unit, normalized unit name and any date, whatever their currency. A rate can still be withdrawn once its supplier or service is inactive.
         */
        readonly patch: operations["reviseSupplierExcursionRate"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/rates/supplier-excursions/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * List supplier excursion rate changes
         * @description Requires a current operator membership with operations.costs or finance.payable. Reservations, Sales and other profiles never read what a supplier charges. Returns recorded before and after snapshots and the visible actor name.
         */
        readonly get: operations["getSupplierExcursionRateHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/agencies": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List agency profiles
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Safe to retry. Sorted by normalized canonical name and then profile ID, with unavailable partners last. Use active=true for profiles currently available. Up to 25 per page with no total.
         */
        readonly get: operations["listPartyAgencies"];
        readonly put?: never;
        /**
         * Create agency profile
         * @description Requires configuration.manage. Reusing the operation ID returns the original tourism snapshot when the actor and intent match. Use partner to create a canonical record or partner_id to explicitly link an existing compatible partner. A matching record yields 409 for explicit linking.
         */
        readonly post: operations["createPartyAgency"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/agencies/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read agency profile
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Safe to retry. Reports canonical partner status and effective availability.
         */
        readonly get: operations["getPartyAgency"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise agency profile
         * @description Requires configuration.manage. Reusing the operation ID returns the original tourism snapshot when the actor and intent match. Declares the desired profile revision and active state. To edit canonical fields, send partner and the current expected_partner_version together. Include every canonical field for this partner type. Send null explicitly to clear a nullable field.
         */
        readonly patch: operations["revisePartyAgency"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/agencies/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read agency history
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Safe to retry. The journal records profile snapshots and the names of changed canonical fields, without storing their values.
         */
        readonly get: operations["getPartyAgencyHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/agencies/{agency}/contacts": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Agency profile that owns the contact. */
                readonly agency: components["parameters"]["PartyAgencyId"];
            };
            readonly cookie?: never;
        };
        /**
         * List contact profiles
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Safe to retry. Sorted by normalized canonical name and then profile ID, with unavailable partners last. Use active=true for profiles currently available. Up to 25 per page with no total.
         */
        readonly get: operations["listPartyContacts"];
        readonly put?: never;
        /**
         * Create contact profile
         * @description Requires configuration.manage. Reusing the operation ID returns the original tourism snapshot when the actor and intent match. Use partner to create a canonical record or partner_id to explicitly link an existing compatible partner. A matching record yields 409 for explicit linking.
         */
        readonly post: operations["createPartyContact"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/agencies/{agency}/contacts/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Agency profile that owns the contact. */
                readonly agency: components["parameters"]["PartyAgencyId"];
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read contact profile
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Safe to retry. Reports canonical partner status and effective availability.
         */
        readonly get: operations["getPartyContact"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise contact profile
         * @description Requires configuration.manage. Reusing the operation ID returns the original tourism snapshot when the actor and intent match. Declares the desired profile revision and active state. To edit canonical fields, send partner and the current expected_partner_version together. Include every canonical field for this partner type. Send null explicitly to clear a nullable field.
         */
        readonly patch: operations["revisePartyContact"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/agencies/{agency}/contacts/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Agency profile that owns the contact. */
                readonly agency: components["parameters"]["PartyAgencyId"];
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read contact history
         * @description Requires a current operator membership with reservations.view, sales.view, finance.view or configuration.manage. Safe to retry. The journal records profile snapshots and the names of changed canonical fields, without storing their values.
         */
        readonly get: operations["getPartyContactHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/suppliers": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List supplier profiles
         * @description Requires a current operator membership with reservations.view, reservations.write, operations.view, operations.dispatch, finance.view or configuration.manage. Safe to retry. Sorted by normalized canonical name and then profile ID, with unavailable partners last. Use active=true for profiles currently available. Up to 25 per page with no total.
         */
        readonly get: operations["listPartySuppliers"];
        readonly put?: never;
        /**
         * Create supplier profile
         * @description Requires operations.dispatch or configuration.manage. Reusing the operation ID returns the original tourism snapshot when the actor and intent match. Use partner to create a canonical record or partner_id to explicitly link an existing compatible partner. A matching record yields 409 for explicit linking.
         */
        readonly post: operations["createPartySupplier"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/suppliers/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read supplier profile
         * @description Requires a current operator membership with reservations.view, reservations.write, operations.view, operations.dispatch, finance.view or configuration.manage. Safe to retry. Reports canonical partner status and effective availability.
         */
        readonly get: operations["getPartySupplier"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise supplier profile
         * @description Requires reservations.write, operations.dispatch or configuration.manage. Changing active additionally requires operations.dispatch or configuration.manage and returns 403 otherwise without modifying state; keeping the current active value is permitted. Updating canonical partner fields shared with an agency or contact requires configuration.manage and returns 403 otherwise. Updates limited to the supplier profile remain permitted. Reusing the operation ID returns the original tourism snapshot when the actor and intent match.
         */
        readonly patch: operations["revisePartySupplier"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/parties/suppliers/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read supplier history
         * @description Requires a current operator membership with reservations.view, reservations.write, operations.view, operations.dispatch, finance.view or configuration.manage. Safe to retry. The journal records profile snapshots and the names of changed canonical fields, without storing their values.
         */
        readonly get: operations["getPartySupplierHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/catalog/zones": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List catalog zones
         * @description Operator catalog. Requires a current membership with reservations.view, operations.view, sales.view, finance.view or configuration.manage, including branch-scoped memberships. Safe to retry. Up to 25 records per page, without a global count.
         */
        readonly get: operations["listCatalogZones"];
        readonly put?: never;
        /**
         * Create a catalog zone
         * @description Requires configuration.manage. Explicit desired state for record fields. Reuse the original operation ID for an identical retry; changes to the command or stale revisions return 409. Duplicate codes or normalized names return the existing record ID. Start with expected_revision 0.
         */
        readonly post: operations["createCatalogZone"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/catalog/zones/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a catalog zone
         * @description Operator catalog. Requires a current membership with reservations.view, operations.view, sales.view, finance.view or configuration.manage, including branch-scoped memberships. Safe to retry.
         */
        readonly get: operations["getCatalogZone"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise a catalog zone
         * @description Requires configuration.manage. Explicit desired state for record fields. Reuse the original operation ID for an identical retry; changes to the command or stale revisions return 409. Duplicate codes or normalized names return the existing record ID. Set active to false to deactivate.
         */
        readonly patch: operations["reviseCatalogZone"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/catalog/zones/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read catalog zone history
         * @description Operator catalog. Requires a current membership with reservations.view, operations.view, sales.view, finance.view or configuration.manage, including branch-scoped memberships. Safe to retry. Changes are append-only and shown newest first, up to 25 entries per page. Historical snapshots retain the recorded schedule.
         */
        readonly get: operations["getCatalogZoneHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/catalog/places": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * List catalog places
         * @description Operator catalog. Requires a current membership with reservations.view, operations.view, sales.view, finance.view or configuration.manage, including branch-scoped memberships. Safe to retry. Up to 25 records per page, without a global count.
         */
        readonly get: operations["listCatalogPlaces"];
        readonly put?: never;
        /**
         * Create a catalog place
         * @description Requires configuration.manage. Explicit desired state for record fields. Reuse the original operation ID for an identical retry; changes to the command or stale revisions return 409. Duplicate codes or normalized names return the existing record ID. Start with expected_revision 0. A zone assignment is explicit, uses an inclusive start and exclusive end, and closes an overlapping prior assignment. Hubs reject assignments. Place responses include current and scheduled assignments in start-date order, using today in America/Santo_Domingo. Omit zone_assignment to preserve the schedule. Reusing the latest start date corrects that interval. An identical current or latest assignment preserves the schedule. Earlier starting changes conflict.
         */
        readonly post: operations["createCatalogPlace"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/catalog/places/{id}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read a catalog place
         * @description Operator catalog. Requires a current membership with reservations.view, operations.view, sales.view, finance.view or configuration.manage, including branch-scoped memberships. Safe to retry. A zone assignment is explicit, uses an inclusive start and exclusive end, and closes an overlapping prior assignment. Hubs reject assignments. Place responses include current and scheduled assignments in start-date order, using today in America/Santo_Domingo. Omit zone_assignment to preserve the schedule. Reusing the latest start date corrects that interval. An identical current or latest assignment preserves the schedule. Earlier starting changes conflict.
         */
        readonly get: operations["getCatalogPlace"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Revise a catalog place
         * @description Requires configuration.manage. Explicit desired state for record fields. Reuse the original operation ID for an identical retry; changes to the command or stale revisions return 409. Duplicate codes or normalized names return the existing record ID. Set active to false to deactivate. A zone assignment is explicit, uses an inclusive start and exclusive end, and closes an overlapping prior assignment. Hubs reject assignments. Place responses include current and scheduled assignments in start-date order, using today in America/Santo_Domingo. Omit zone_assignment to preserve the schedule. Reusing the latest start date corrects that interval. An identical current or latest assignment preserves the schedule. Earlier starting changes conflict.
         */
        readonly patch: operations["reviseCatalogPlace"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/catalog/places/{id}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        /**
         * Read catalog place history
         * @description Operator catalog. Requires a current membership with reservations.view, operations.view, sales.view, finance.view or configuration.manage, including branch-scoped memberships. Safe to retry. Changes are append-only and shown newest first, up to 25 entries per page.
         */
        readonly get: operations["getCatalogPlaceHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/support": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Temporary support: supportGetIdentity
         * @description Current operator memberships only; grants are not unioned. Safe to retry.
         */
        readonly get: operations["supportGetIdentity"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/support/memberships": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /**
         * Temporary support: supportListMemberships
         * @description Admin directory within authorized operator/branch, including revoked memberships but excluding deleted users. No other query filters accepted. Maximum 25 rows/page, no global count. Safe to retry; concurrent writes require refreshing page 1.
         */
        readonly get: operations["supportListMemberships"];
        readonly put?: never;
        /**
         * Temporary support: supportCreateMembership
         * @description MFA-verified admin only, never own membership or foreign user. expected_revision must be 0. Exact same actor/operation_id/payload replay returns original result with no extra audit; changed intent conflicts. Keep UUID across retries; never generate a new one after unknown outcome. Delegation cannot exceed actor scope/expiry.
         */
        readonly post: operations["supportCreateMembership"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/support/memberships/{membership}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly membership: components["parameters"]["TargetMembership"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /**
         * Temporary support: supportReviseMembership
         * @description Explicit desired-state command, not a sparse merge patch: all required input fields must be supplied. expected_revision 1..2147483646 prevents lost updates. Same operation_id and exact original actor/payload replay original result, even after later revisions. Changed intent/stale revision returns 409. Revocation retains history and never changes credentials; admin cannot revise own membership.
         */
        readonly patch: operations["supportReviseMembership"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/support/memberships/{membership}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly membership: components["parameters"]["TargetMembership"];
            };
            readonly cookie?: never;
        };
        /**
         * Temporary support: supportGetMembershipHistory
         * @description Admin read-only audit. Both before/after scopes must be visible; moving a membership never reveals older broader history. Foreign and unknown IDs have identical 403. No mutation/rollback endpoint. Only page query accepted; 25/page, no global count. Safe to retry.
         */
        readonly get: operations["supportGetMembershipHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/support/users/invite": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /**
         * Temporary support: supportInviteUser
         * @description MFA-verified admin creates canonical user/Partner/membership/audit/token/encrypted mail atomically. Never accepts password, operator, global role or return URL. Exact actor/operation_id/payload replay returns original snapshot and sends no additional mail; conflicting email/intent returns 409. Reuse UUID after uncertainty. Recipient chooses password via canonical recovery, preserving required MFA. No account import or impersonation.
         */
        readonly post: operations["supportInviteUser"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** @description Safe bootstrap/read; never returns a private identity or an MFA secret. Invalid authenticated sessions are cleared. Always obtain current csrf_token after failed login. */
        readonly get: operations["getSession"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/login": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description Not automatically retryable. Valid password precedes MFA validation. Never pass both a nonempty code and recovery_code. Rate limits are shared and ignore untrusted forwarded IPs. Required but unenrolled MFA returns 409 mfa_enrollment_required; missing/invalid MFA returns 422 mfa_required. Already authenticated returns 409. Success rotates the session; no remember-me. */
        readonly post: operations["login"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/logout": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description Idempotent logout, also abandons pending enrolment. On uncertain result bootstrap GET /session before retrying with its current CSRF token. */
        readonly post: operations["logout"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/revoke-others": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description Requires valid Apollo session and current password. Rehashing invalidates other session fingerprints; preserves current MFA proof. Not automatically retryable after an uncertain result. */
        readonly post: operations["revokeOtherSessions"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/mfa/enroll": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description Not automatically retryable: a new start replaces this session's encrypted pending challenge. Valid credentials and active operator membership required; account must not already have MFA. Challenge lasts 300 seconds and does not authenticate. */
        readonly post: operations["startMfaEnrolment"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/mfa/confirm": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description Consumes this session's challenge/TOTP, atomically stores canonical encrypted MFA and audit and authenticates. Eight recovery codes returned once: never automatically retry after unknown outcome; check session and follow recovery procedure if codes were not received. */
        readonly post: operations["confirmMfaEnrolment"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/mfa/recovery/start": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description Password alone cannot recover MFA. Requires the personally delivered one-use authorization for this account, operator and recovery revision, valid for 600 seconds. Atomically consumes authorization and creates a persistent encrypted challenge bound to the rotated server session for 300 seconds. Requires active exclusive operator identity, including no foreign historical memberships. No automatic retries: lost response requires renewed personal authorization. Does not authenticate; secret shown only in the first private response. Shared per-email/IP start budget ignores forwarded IPs. */
        readonly post: operations["startMfaRecoveryEnrolment"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/mfa/recovery/confirm": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description Only this server session's challenge can be confirmed. User/operator/challenge/revision are server-owned, never accepted as fields. Requires current exclusive active identity, unchanged canonical credentials, unexpired challenge and a new valid TOTP. Five invalid codes exhaust the persistent challenge budget. Atomically advances recovery epoch, installs canonical encrypted MFA and hashed one-use recovery codes, removes pending fence and records audit; then authenticates with the fingerprint captured at commit. Eight codes displayed once; never auto-retry after unknown result. Check session/login with new authenticator instead; codes are not replayable. Cancel/logout cannot restore a spent authorization or release pending recovery. */
        readonly post: operations["confirmMfaRecoveryEnrolment"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/password/request": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description Generic 202 regardless of email eligibility; encrypted delivery uses the canonical broker and queue. No token in response. Do not automatically resend after uncertainty; duplicate eligible mail is throttled. Does not remove MFA or recover lost-all-factor accounts. */
        readonly post: operations["requestPasswordRecovery"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/session/password/reset": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description One-use token expires after 60 minutes. Atomic password/audit/token/queue update, then logout; no automatic login, no MFA/membership reset. Password: minimum 12 characters, at most 72 UTF-8 bytes, no NUL, exact confirmation. Token arrives in trusted mail URL fragment and must be cleared from browser URL. Never auto-retry after unknown result. */
        readonly post: operations["resetPassword"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** @description Current operator memberships only; grants are not unioned. Safe to retry. */
        readonly get: operations["getIdentity"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/context": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** @description Selects exactly one current context; never mixes capabilities. Foreign, revoked, malformed or absent selection fails closed. Safe to retry. */
        readonly get: operations["getMembershipContext"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/areas/{area}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly area: "reservations" | "operations" | "sales" | "finance" | "administration";
            };
            readonly cookie?: never;
        };
        /** @description Authorized navigation projection, not a business record query or an implemented module. Safe to retry. */
        readonly get: operations["getAuthorizedArea"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/memberships": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        /** @description Admin directory within authorized operator/branch, including revoked memberships but excluding deleted users. No other query filters accepted. Maximum 25 rows/page, no global count. Safe to retry; concurrent writes require refreshing page 1. */
        readonly get: operations["listMemberships"];
        readonly put?: never;
        /** @description MFA-verified admin only, never own membership or foreign user. expected_revision must be 0. Exact same actor/operation_id/payload replay returns original result with no extra audit; changed intent conflicts. Keep UUID across retries; never generate a new one after unknown outcome. Delegation cannot exceed actor scope/expiry. */
        readonly post: operations["createMembership"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/memberships/{membership}": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly membership: components["parameters"]["TargetMembership"];
            };
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        /** @description Explicit desired-state command, not a sparse merge patch: all required input fields must be supplied. expected_revision 1..2147483646 prevents lost updates. Same operation_id and exact original actor/payload replay original result, even after later revisions. Changed intent/stale revision returns 409. Revocation retains history and never changes credentials; admin cannot revise own membership. */
        readonly patch: operations["reviseMembership"];
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/memberships/{membership}/history": {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly membership: components["parameters"]["TargetMembership"];
            };
            readonly cookie?: never;
        };
        /** @description Admin read-only audit. Both before/after scopes must be visible; moving a membership never reveals older broader history. Foreign and unknown IDs have identical 403. No mutation/rollback endpoint. Only page query accepted; 25/page, no global count. Safe to retry. */
        readonly get: operations["getMembershipHistory"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/users/invite": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description MFA-verified admin creates canonical user/Partner/membership/audit/token/encrypted mail atomically. Never accepts password, operator, global role or return URL. Exact actor/operation_id/payload replay returns original snapshot and sends no additional mail; conflicting email/intent returns 409. Reuse UUID after uncertainty. Recipient chooses password via canonical recovery, preserving required MFA. No account import or impersonation. */
        readonly post: operations["inviteUser"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/users/{user}/mfa-recovery": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** @description MFA-verified operator-wide General Administrator only. Safe read, no query filters. Returns only current recovery revision and pending flag, never factors, grants or evidence. Any foreign membership, including inactive/historical, or unknown target has the same 403. Use revision as expected_revision for a new authorization. */
        readonly get: operations["getMfaRecoveryState"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/mfa-recovery/authorizations": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly get?: never;
        readonly put?: never;
        /** @description After personal identity verification outside Apollo, an MFA-verified operator-wide General Administrator records reason/evidence reference. New authorizations never target self, branch-only or shared/foreign identity. Atomically revokes sessions/factors and blocks password-only access without changing permissions. Authorization token expires in 600 seconds, disclosed only on first response, delivered personally, not by email. Exact actor/operation_id/payload replay returns immutable metadata with token=null and replayed=true, even if the target was later disabled/shared; original approver must still have current authority and MFA, no new mutation or token occurs. Changed intent/stale revision conflicts. Keep operation_id after unknown outcome; if first token was lost issue a NEW personal authorization using refreshed revision, never expect replay to recover it. This endpoint authorizes recovery, not completed enrollment. */
        readonly post: operations["authorizeMfaRecovery"];
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
    readonly "/api/apollo/v1/identity/security-events": {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        /** @description Operator-wide audit.view only; branch-limited admins denied because credential events are account-wide. GET/HEAD only, no writes or new read events. Historical events survive current identity revocation/deletion. Only page query accepted; 25/page, no global count. Safe to retry; concurrent new events require refreshing page 1. */
        readonly get: operations["listSecurityEvents"];
        readonly put?: never;
        readonly post?: never;
        readonly delete?: never;
        readonly options?: never;
        readonly head?: never;
        readonly patch?: never;
        readonly trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        readonly FinanceBillableService: {
            readonly service_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly type: "transfer" | "excursion";
            readonly reservation_id: components["schemas"]["Uuid"];
            readonly reservation_code: string;
            readonly branch_id: string | null;
            readonly agency_id: components["schemas"]["Uuid"] | null;
            readonly agency_name: string | null;
            readonly agency_reference: string | null;
            readonly holder_name: string;
            /**
             * Format: date
             * @description Day of the service in America/Santo_Domingo.
             */
            readonly service_date: string;
            readonly description: string;
            readonly charge_unit: ("service" | "person" | "group" | "unit") | null;
            readonly quantity: number | null;
            readonly currency: ("USD" | "DOP" | "EUR") | null;
            readonly amount: string | null;
            /** @description The mission ended as a no-show. It is left out of the fortnight unless a person includes it. */
            readonly no_show: boolean;
            /** @description Why it cannot be invoiced yet. Null when it can. */
            readonly reason: ("price_pending" | "currency_unsupported" | "no_charge" | "amount_out_of_range" | "suspended" | "cancelled" | "removed") | null;
        };
        readonly FinanceBillableServicePage: {
            readonly data: readonly components["schemas"]["FinanceBillableService"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceExcludedService: {
            readonly service_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly type: "transfer" | "excursion";
            readonly reservation_id: components["schemas"]["Uuid"];
            readonly reservation_code: string;
            readonly branch_id: string | null;
            readonly agency_id: components["schemas"]["Uuid"] | null;
            readonly agency_name: string | null;
            readonly agency_reference: string | null;
            readonly holder_name: string;
            /**
             * Format: date
             * @description Day of the service in America/Santo_Domingo.
             */
            readonly service_date: string;
            readonly description: string;
            readonly charge_unit: ("service" | "person" | "group" | "unit") | null;
            readonly quantity: number | null;
            readonly currency: ("USD" | "DOP" | "EUR") | null;
            readonly amount: string | null;
            /** @description The mission ended as a no-show. It is left out of the fortnight unless a person includes it. */
            readonly no_show: boolean;
            /**
             * @description Why it is not in the invoice.
             * @enum {string}
             */
            readonly reason: "price_pending" | "currency_unsupported" | "no_charge" | "amount_out_of_range" | "suspended" | "cancelled" | "removed" | "invoiced" | "other_currency" | "no_show";
        };
        readonly FinanceInvoiceLine: {
            readonly service_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly type: "transfer" | "excursion";
            readonly reservation_id: components["schemas"]["Uuid"];
            readonly reservation_code: string;
            readonly branch_id: string | null;
            readonly agency_reference: string | null;
            readonly holder_name: string;
            /**
             * Format: date
             * @description Day of the service in America/Santo_Domingo.
             */
            readonly service_date: string;
            readonly description: string;
            /** @enum {string} */
            readonly charge_unit: "service" | "person" | "group" | "unit";
            readonly quantity: number;
            readonly base_amount: string;
            /**
             * @description Provisional until the accountant confirms the tax.
             * @enum {string}
             */
            readonly tax_treatment: "exempt";
            readonly tax_amount: string;
            readonly total_amount: string;
        };
        readonly FinanceFortnightInvoice: {
            /**
             * Format: date
             * @description Accounting day. Its month must be open and, for dollars, the day needs its approved rate.
             */
            readonly invoice_date: string;
            readonly agency_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /**
             * Format: date
             * @description First day of the fortnight: the 1st, up to the 15th, or the 16th, up to the end of the month.
             */
            readonly fortnight_start: string;
            /** @description Only the services of this branch. */
            readonly branch_id?: string;
            /** @description No-shows of the fortnight that the person decides to charge. */
            readonly no_show_ids?: readonly components["schemas"]["Uuid"][];
        };
        readonly FinanceServicesInvoice: {
            /**
             * Format: date
             * @description Accounting day. Its month must be open and, for dollars, the day needs its approved rate.
             */
            readonly invoice_date: string;
            /** @description Services of one agency, or of one direct reservation, in one currency. */
            readonly service_ids: readonly components["schemas"]["Uuid"][];
        };
        readonly FinanceInvoicePreviewRequest: components["schemas"]["FinanceFortnightInvoice"] | components["schemas"]["FinanceServicesInvoice"];
        readonly FinanceFortnightInvoiceIssue: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            /** @description The one of the preview. */
            readonly fingerprint: string;
            /**
             * Format: date
             * @description Accounting day. Its month must be open and, for dollars, the day needs its approved rate.
             */
            readonly invoice_date: string;
            readonly agency_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /**
             * Format: date
             * @description First day of the fortnight: the 1st, up to the 15th, or the 16th, up to the end of the month.
             */
            readonly fortnight_start: string;
            /** @description Only the services of this branch. */
            readonly branch_id?: string;
            /** @description No-shows of the fortnight that the person decides to charge. */
            readonly no_show_ids?: readonly components["schemas"]["Uuid"][];
        };
        readonly FinanceServicesInvoiceIssue: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            /** @description The one of the preview. */
            readonly fingerprint: string;
            /**
             * Format: date
             * @description Accounting day. Its month must be open and, for dollars, the day needs its approved rate.
             */
            readonly invoice_date: string;
            /** @description Services of one agency, or of one direct reservation, in one currency. */
            readonly service_ids: readonly components["schemas"]["Uuid"][];
        };
        readonly FinanceInvoiceIssue: components["schemas"]["FinanceFortnightInvoiceIssue"] | components["schemas"]["FinanceServicesInvoiceIssue"];
        readonly FinanceInvoicePreview: {
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string | null;
            } | null;
            readonly branch_id: string | null;
            readonly currency: ("DOP" | "USD") | null;
            /** Format: date */
            readonly invoice_date: string;
            readonly due_date: string | null;
            readonly payment_term_days: number | null;
            /** @description True for an agency invoice when neither an agency term nor a general term is configured. */
            readonly payment_term_missing: boolean;
            readonly fortnight_start: string | null;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            readonly rate: string | null;
            readonly total_pesos: string | null;
            /** @description States that the document is internal and has no fiscal value. */
            readonly notice: string;
            readonly lines: readonly components["schemas"]["FinanceInvoiceLine"][];
            readonly excluded: readonly components["schemas"]["FinanceExcludedService"][];
            readonly obstacles: readonly ("nothing_to_invoice" | "service_not_billable" | "customer_unavailable" | "rate_missing" | "period_not_open" | "branch_not_provisioned" | "ledger_not_provisioned")[];
            /** @description Identifies this content for the issue. Null while there are obstacles. */
            readonly fingerprint: string | null;
        };
        readonly FinanceInvoicePreviewResponse: {
            readonly data: components["schemas"]["FinanceInvoicePreview"];
        };
        readonly FinanceInvoice: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "issued";
            readonly entry_id: components["schemas"]["Uuid"];
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly rate: string | null;
            /** Format: date */
            readonly invoice_date: string;
            readonly fortnight_start: string | null;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            /** @description States that the document is internal and has no fiscal value. */
            readonly notice: string;
            readonly issued_by_user_id: number;
            readonly issued_at: components["schemas"]["UtcInstant"];
            /** Format: date */
            readonly due_date: string;
        };
        readonly FinanceInvoiceResponse: {
            readonly data: components["schemas"]["FinanceInvoice"];
        };
        readonly FinanceInvoiceListItem: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "issued";
            readonly entry_id: components["schemas"]["Uuid"];
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly rate: string | null;
            /** Format: date */
            readonly invoice_date: string;
            readonly fortnight_start: string | null;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            /** @description States that the document is internal and has no fiscal value. */
            readonly notice: string;
            readonly issued_by_user_id: number;
            readonly issued_at: components["schemas"]["UtcInstant"];
            readonly issued_by_name: string | null;
            /** Format: date */
            readonly due_date: string;
        };
        readonly FinanceInvoiceDownload: {
            readonly operation_id: components["schemas"]["Uuid"];
        };
        readonly FinanceInvoicePage: {
            readonly data: readonly components["schemas"]["FinanceInvoiceListItem"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceInvoiceDetail: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "issued";
            readonly entry_id: components["schemas"]["Uuid"];
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly rate: string | null;
            /** Format: date */
            readonly invoice_date: string;
            readonly fortnight_start: string | null;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            /** @description States that the document is internal and has no fiscal value. */
            readonly notice: string;
            readonly issued_by_user_id: number;
            readonly issued_at: components["schemas"]["UtcInstant"];
            readonly issued_by_name: string | null;
            readonly lines: readonly components["schemas"]["FinanceInvoiceLine"][];
            /** Format: date */
            readonly due_date: string;
        };
        readonly FinanceInvoiceDetailResponse: {
            readonly data: components["schemas"]["FinanceInvoiceDetail"];
        };
        readonly FinanceServicesCredit: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly invoice_id: components["schemas"]["Uuid"];
            /** @description Services of the invoice whose whole lines are credited. */
            readonly service_ids: readonly components["schemas"]["Uuid"][];
            readonly reason: string;
        };
        readonly FinanceInvoiceVoid: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly invoice_id: components["schemas"]["Uuid"];
            /**
             * @description Credits every line that is left.
             * @constant
             */
            readonly void: true;
            readonly reason: string;
        };
        readonly FinanceCreditNoteRequest: components["schemas"]["FinanceServicesCredit"] | components["schemas"]["FinanceInvoiceVoid"];
        readonly FinanceCreditNote: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "pending" | "issued" | "rejected";
            /** @description Null until it is approved. */
            readonly number: string | null;
            readonly entry_id: components["schemas"]["Uuid"] | null;
            /** @description Day of the approval in America/Santo_Domingo, never earlier than the invoice. */
            readonly note_date: string | null;
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string;
            /** Format: date */
            readonly invoice_date: string;
            /** @description It takes back every line that was left. */
            readonly voids_invoice: boolean;
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The one of the invoice. */
            readonly rate: string | null;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            readonly reason: string;
            /** @description States that the document is internal and has no fiscal value. */
            readonly notice: string;
            readonly approval_id: components["schemas"]["Uuid"];
            /** @description The one that the decision expects. */
            readonly approval_revision: number;
            readonly requested_by_user_id: number;
            readonly requested_at: components["schemas"]["UtcInstant"];
            readonly decided_by_user_id: number | null;
            readonly decided_at: components["schemas"]["UtcInstant"] | null;
        };
        readonly FinanceCreditNoteResponse: {
            readonly data: components["schemas"]["FinanceCreditNote"];
        };
        readonly FinanceCreditNoteListItem: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "pending" | "issued" | "rejected";
            /** @description Null until it is approved. */
            readonly number: string | null;
            readonly entry_id: components["schemas"]["Uuid"] | null;
            /** @description Day of the approval in America/Santo_Domingo, never earlier than the invoice. */
            readonly note_date: string | null;
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string;
            /** Format: date */
            readonly invoice_date: string;
            /** @description It takes back every line that was left. */
            readonly voids_invoice: boolean;
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The one of the invoice. */
            readonly rate: string | null;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            readonly reason: string;
            /** @description States that the document is internal and has no fiscal value. */
            readonly notice: string;
            readonly approval_id: components["schemas"]["Uuid"];
            /** @description The one that the decision expects. */
            readonly approval_revision: number;
            readonly requested_by_user_id: number;
            readonly requested_at: components["schemas"]["UtcInstant"];
            readonly decided_by_user_id: number | null;
            readonly decided_at: components["schemas"]["UtcInstant"] | null;
            readonly requested_by_name: string | null;
            readonly decided_by_name: string | null;
        };
        readonly FinanceCreditNotePage: {
            readonly data: readonly components["schemas"]["FinanceCreditNoteListItem"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceCreditNoteDetail: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "pending" | "issued" | "rejected";
            /** @description Null until it is approved. */
            readonly number: string | null;
            readonly entry_id: components["schemas"]["Uuid"] | null;
            /** @description Day of the approval in America/Santo_Domingo, never earlier than the invoice. */
            readonly note_date: string | null;
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string;
            /** Format: date */
            readonly invoice_date: string;
            /** @description It takes back every line that was left. */
            readonly voids_invoice: boolean;
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The one of the invoice. */
            readonly rate: string | null;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            readonly reason: string;
            /** @description States that the document is internal and has no fiscal value. */
            readonly notice: string;
            readonly approval_id: components["schemas"]["Uuid"];
            /** @description The one that the decision expects. */
            readonly approval_revision: number;
            readonly requested_by_user_id: number;
            readonly requested_at: components["schemas"]["UtcInstant"];
            readonly decided_by_user_id: number | null;
            readonly decided_at: components["schemas"]["UtcInstant"] | null;
            readonly requested_by_name: string | null;
            readonly decided_by_name: string | null;
            /** @description Why approving a pending request now would be a conflict. */
            readonly obstacles: readonly ("already_credited" | "period_not_open" | "journal_not_provisioned")[];
            readonly lines: readonly components["schemas"]["FinanceInvoiceLine"][];
        };
        readonly FinanceCreditNoteDetailResponse: {
            readonly data: components["schemas"]["FinanceCreditNoteDetail"];
        };
        readonly FinanceInvoiceException: {
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string;
            readonly service_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly type: "transfer" | "excursion";
            readonly reservation_id: components["schemas"]["Uuid"];
            readonly reservation_code: string;
            readonly differences: readonly ("removed" | "suspended" | "cancelled" | "customer" | "holder" | "service_date" | "description" | "quantity" | "amount")[];
            readonly invoiced: {
                readonly customer_name: string;
                readonly holder_name: string;
                /**
                 * Format: date
                 * @description Day of the service in America/Santo_Domingo.
                 */
                readonly service_date: string;
                readonly description: string;
                readonly quantity: number | null;
                readonly currency: string | null;
                readonly amount: string | null;
            };
            readonly current: {
                readonly customer_name: string;
                readonly holder_name: string;
                /**
                 * Format: date
                 * @description Day of the service in America/Santo_Domingo.
                 */
                readonly service_date: string;
                readonly description: string;
                readonly quantity: number | null;
                readonly currency: string | null;
                readonly amount: string | null;
            } | null;
        };
        readonly FinanceInvoiceExceptionPage: {
            readonly data: readonly components["schemas"]["FinanceInvoiceException"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinancePeriod: {
            readonly id: components["schemas"]["Uuid"];
            /** @description Accounting month in America/Santo_Domingo. */
            readonly month: string;
            /** @enum {string} */
            readonly status: "open" | "closed";
            readonly revision: number;
        };
        readonly FinancePeriodResponse: {
            readonly data: components["schemas"]["FinancePeriod"];
        };
        readonly FinancePeriodPage: {
            readonly data: readonly components["schemas"]["FinancePeriod"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinancePeriodOpen: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            /** @description Accounting month in America/Santo_Domingo. */
            readonly month: string;
        };
        readonly FinancePeriodClosure: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
        };
        readonly FinanceAgencyReceipt: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly agency_id: components["schemas"]["Uuid"];
            readonly branch_id: string;
            /**
             * @description Cash enters the cash box of the branch; the others enter its bank.
             * @enum {string}
             */
            readonly method: "cash" | "transfer" | "terminal";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description Greater than zero. */
            readonly amount: string;
            /**
             * Format: date
             * @description Day the money was received, not in the future. Its month must be open and, for dollars, the day needs an approved rate.
             */
            readonly receipt_date: string;
            /** @description Required unless it is cash. Card numbers are rejected. */
            readonly reference?: string;
        };
        readonly FinanceHolderReceipt: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            /** @description Reservation of a direct sale. */
            readonly reservation_id: components["schemas"]["Uuid"];
            readonly branch_id: string;
            /**
             * @description Cash enters the cash box of the branch; the others enter its bank.
             * @enum {string}
             */
            readonly method: "cash" | "transfer" | "terminal";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description Greater than zero. */
            readonly amount: string;
            /**
             * Format: date
             * @description Day the money was received, not in the future. Its month must be open and, for dollars, the day needs an approved rate.
             */
            readonly receipt_date: string;
            /** @description Required unless it is cash. Card numbers are rejected. */
            readonly reference?: string;
        };
        readonly FinanceReceiptRequest: components["schemas"]["FinanceAgencyReceipt"] | components["schemas"]["FinanceHolderReceipt"];
        /** @description rate_missing: the day has no approved rate for dollars. period_not_open: the month of the date is closed or was never opened. conflict: anything else. */
        readonly FinanceReceiptConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "rate_missing" | "period_not_open";
                readonly message: string;
            };
        };
        /** @description period_not_open: the month of the application is closed or was never opened. conflict: anything else. No rate is needed: the receipt and the invoice keep theirs. */
        readonly FinanceApplicationConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "period_not_open";
                readonly message: string;
            };
        };
        readonly FinanceReceiptBranchesResponse: {
            readonly data: readonly {
                readonly branch_id: string;
            }[];
        };
        readonly FinanceDirectSaleResponse: {
            readonly data: {
                readonly reservation_id: components["schemas"]["Uuid"];
                readonly reservation_code: string;
                readonly holder_name: string;
                /** @description Branch of the reservation. Null when it has none. */
                readonly branch_id: string | null;
            };
        };
        readonly FinanceReceipt: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "registered" | "reversed";
            readonly revision: number;
            readonly entry_id: components["schemas"]["Uuid"];
            /** @description Branch whose cash box or bank received the money. */
            readonly branch_id: string;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly method: "cash" | "transfer" | "terminal";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day it was received. */
            readonly rate: string | null;
            readonly amount: string;
            /** @description Not applied to any invoice, so it is owed to the customer. Zero once it is reversed. */
            readonly unapplied_amount: string;
            /** Format: date */
            readonly receipt_date: string;
            readonly reference: string | null;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
        };
        readonly FinanceReceiptResponse: {
            readonly data: components["schemas"]["FinanceReceipt"];
        };
        readonly FinanceReceiptReversal: {
            /** @enum {string} */
            readonly status: "pending" | "issued";
            readonly number: string | null;
            readonly entry_id: components["schemas"]["Uuid"] | null;
            /** @description Day of the approval in America/Santo_Domingo, never earlier than the receipt. */
            readonly reversal_date: string | null;
            readonly reason: string;
            readonly approval_id: components["schemas"]["Uuid"];
            readonly approval_revision: number;
            readonly requested_by_user_id: number;
            readonly requested_at: components["schemas"]["UtcInstant"];
            readonly decided_by_user_id: number | null;
            readonly decided_at: components["schemas"]["UtcInstant"] | null;
            readonly requested_by_name: string | null;
            readonly decided_by_name: string | null;
        };
        readonly FinanceReceiptDetail: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "registered" | "reversed";
            readonly revision: number;
            readonly entry_id: components["schemas"]["Uuid"];
            /** @description Branch whose cash box or bank received the money. */
            readonly branch_id: string;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly method: "cash" | "transfer" | "terminal";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day it was received. */
            readonly rate: string | null;
            readonly amount: string;
            /** @description Not applied to any invoice, so it is owed to the customer. Zero once it is reversed. */
            readonly unapplied_amount: string;
            /** Format: date */
            readonly receipt_date: string;
            readonly reference: string | null;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
            /** @description Request that nobody rejected. */
            readonly reversal: components["schemas"]["FinanceReceiptReversal"] | null;
            readonly registered_by_name: string | null;
        };
        readonly FinanceReceiptDetailResponse: {
            readonly data: components["schemas"]["FinanceReceiptDetail"];
        };
        readonly FinanceReceiptPage: {
            readonly data: readonly components["schemas"]["FinanceReceiptDetail"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceApplicationRequest: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly invoice_id: components["schemas"]["Uuid"];
            /** @description Greater than zero, up to what is left of the receipt and of the invoice. */
            readonly amount: string;
        };
        readonly FinanceApplicationRelease: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly cause: "application_release" | "receipt_reversal" | "credit_note";
            readonly approval_id: components["schemas"]["Uuid"];
            readonly entry_id: components["schemas"]["Uuid"];
            readonly number: string;
            readonly amount: string;
            /** Format: date */
            readonly release_date: string;
        };
        readonly FinanceReceiptApplication: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "applied" | "released";
            readonly revision: number;
            readonly receipt_id: components["schemas"]["Uuid"];
            readonly receipt_number: string;
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string;
            readonly customer_name: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly amount: string;
            /** @description What still pays the invoice, without what was released. */
            readonly applied_amount: string;
            readonly entry_id: components["schemas"]["Uuid"];
            readonly number: string;
            /**
             * Format: date
             * @description Day it was applied in America/Santo_Domingo, never earlier than the receipt or the invoice.
             */
            readonly application_date: string;
            readonly applied_by_user_id: number;
            readonly applied_at: components["schemas"]["UtcInstant"];
            /** @description Request to undo it that waits for a decision. */
            readonly pending_release_approval_id: components["schemas"]["Uuid"] | null;
            readonly releases: readonly components["schemas"]["FinanceApplicationRelease"][];
        };
        readonly FinanceReceiptApplicationResponse: {
            readonly data: components["schemas"]["FinanceReceiptApplication"];
        };
        readonly FinanceReceiptApplicationItem: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "applied" | "released";
            readonly revision: number;
            /** @description Null when it belongs to a branch the member does not see. */
            readonly receipt_id: components["schemas"]["Uuid"] | null;
            /** @description Null when it belongs to a branch the member does not see. */
            readonly receipt_number: string | null;
            /** @description Null when it belongs to a branch the member does not see. */
            readonly invoice_id: components["schemas"]["Uuid"] | null;
            /** @description Null when it belongs to a branch the member does not see. */
            readonly invoice_number: string | null;
            readonly customer_name: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly amount: string;
            /** @description What still pays the invoice, without what was released. */
            readonly applied_amount: string;
            readonly entry_id: components["schemas"]["Uuid"];
            readonly number: string;
            /**
             * Format: date
             * @description Day it was applied in America/Santo_Domingo, never earlier than the receipt or the invoice.
             */
            readonly application_date: string;
            readonly applied_by_user_id: number;
            readonly applied_at: components["schemas"]["UtcInstant"];
            /** @description Request to undo it that waits for a decision. */
            readonly pending_release_approval_id: components["schemas"]["Uuid"] | null;
            readonly releases: readonly components["schemas"]["FinanceApplicationRelease"][];
            readonly applied_by_name: string | null;
        };
        readonly FinanceReceiptApplicationPage: {
            readonly data: readonly components["schemas"]["FinanceReceiptApplicationItem"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceInvoiceBalance: {
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly number: string;
            /** Format: date */
            readonly invoice_date: string;
            /** @description Null when it has services of several branches or of none. */
            readonly branch_id: string | null;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly total_amount: string;
            readonly credited_amount: string;
            readonly applied_amount: string;
            /** @description Total less credited and applied. Never negative. */
            readonly balance: string;
            /** @enum {string} */
            readonly status: "open" | "settled";
            /** Format: date */
            readonly due_date: string;
            /** @description Days past due date today in America/Santo_Domingo, or 0 when not due or settled. */
            readonly days_overdue: number;
        };
        readonly FinanceInvoiceBalancePage: {
            readonly data: readonly components["schemas"]["FinanceInvoiceBalance"][];
            readonly page: number;
            readonly has_more: boolean;
            /**
             * Format: date
             * @description Today in America/Santo_Domingo.
             */
            readonly as_of: string;
        };
        readonly FinanceStatementMovement: {
            /** @enum {string} */
            readonly type: "invoice" | "credit_note" | "receipt" | "receipt_reversal";
            /** @description Invoice, credit note or receipt. */
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** Format: date */
            readonly date: string;
            /** @description Positive when the customer owes more. */
            readonly amount: string;
            /** @description What the customer owed after it. Negative when it is in their favor. */
            readonly balance: string;
        };
        readonly FinanceStatementPage: {
            readonly data: readonly components["schemas"]["FinanceStatementMovement"][];
            readonly page: number;
            readonly has_more: boolean;
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly summary: {
                readonly invoiced: string;
                readonly credited: string;
                /** @description Without the reversed receipts. */
                readonly received: string;
                /** @description Invoiced less credited and received. */
                readonly balance: string;
                /** @description Open balance of the invoices. */
                readonly receivable: string;
                /** @description Received and not applied to any invoice: in favor of the customer. */
                readonly unapplied: string;
                /** @description Open balance of invoices past their due date today in America/Santo_Domingo. */
                readonly overdue: string;
            };
            /**
             * Format: date
             * @description Today in America/Santo_Domingo.
             */
            readonly as_of: string;
        };
        readonly FinanceAgingRow: {
            readonly customer: {
                /** @enum {string} */
                readonly type: "agency" | "holder";
                readonly agency_id: components["schemas"]["Uuid"] | null;
                /** @description Reservation of a direct sale. */
                readonly reservation_id: components["schemas"]["Uuid"] | null;
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly days_31_60: string;
            readonly days_61_90: string;
            readonly days_over_90: string;
            readonly total: string;
            readonly not_due: string;
            readonly days_1_30: string;
        };
        readonly FinanceAgingTotal: {
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly days_31_60: string;
            readonly days_61_90: string;
            readonly days_over_90: string;
            readonly total: string;
            readonly not_due: string;
            readonly days_1_30: string;
        };
        readonly FinanceAgingPage: {
            readonly data: readonly components["schemas"]["FinanceAgingRow"][];
            readonly page: number;
            readonly has_more: boolean;
            /** @description Of every customer, by currency. */
            readonly totals: readonly components["schemas"]["FinanceAgingTotal"][];
            /**
             * Format: date
             * @description Today in America/Santo_Domingo.
             */
            readonly as_of: string;
        };
        readonly FinancePayablesAgingTotal: {
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly days_0_30: string;
            readonly days_31_60: string;
            readonly days_61_90: string;
            readonly days_over_90: string;
            readonly total: string;
        };
        readonly FinancePaymentTermAgency: {
            readonly agency_id: components["schemas"]["Uuid"];
            readonly agency_name: string | null;
            readonly days: number;
        };
        readonly FinancePaymentTermAgencyInput: {
            readonly agency_id: components["schemas"]["Uuid"];
            readonly days: number;
        };
        readonly FinancePaymentTerms: {
            readonly revision: number;
            readonly default_days: number | null;
            readonly agencies: readonly components["schemas"]["FinancePaymentTermAgency"][];
            readonly saved_at: components["schemas"]["UtcInstant"] | null;
        };
        readonly FinancePaymentTermsResponse: {
            readonly data: components["schemas"]["FinancePaymentTerms"];
        };
        readonly FinancePaymentTermsInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly default_days: number | null;
            readonly agencies: readonly components["schemas"]["FinancePaymentTermAgencyInput"][];
        };
        readonly FinancePaymentTermsSnapshot: {
            readonly revision: number;
            readonly default_days: number | null;
            readonly agencies: readonly components["schemas"]["FinancePaymentTermAgency"][];
        };
        readonly FinancePaymentTermsChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["FinancePaymentTermsSnapshot"] | null;
            readonly after: components["schemas"]["FinancePaymentTermsSnapshot"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly FinancePaymentTermsHistoryPage: {
            readonly data: readonly components["schemas"]["FinancePaymentTermsChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceReopeningRequest: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly reason: string;
        };
        readonly FinancePeriodChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly action: "opened" | "closed" | "reopened";
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["FinancePeriod"] | null;
            readonly after: components["schemas"]["FinancePeriod"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly FinancePeriodHistoryPage: {
            readonly data: readonly components["schemas"]["FinancePeriodChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        /** @description Last request about the record that a second person decides. */
        readonly FinanceTreasuryRequest: {
            /** @enum {string} */
            readonly status: "pending" | "approved" | "rejected";
            readonly reason: string;
            readonly approval_id: components["schemas"]["Uuid"];
            readonly approval_revision: number;
            readonly requested_by_user_id: number;
            readonly requested_at: components["schemas"]["UtcInstant"];
            readonly decided_by_user_id: number | null;
            readonly decided_at: components["schemas"]["UtcInstant"] | null;
            /** @description Entry that it posted. Always null in a reopening. */
            readonly entry_id: components["schemas"]["Uuid"] | null;
            readonly number: string | null;
            readonly entry_date: string | null;
            readonly requested_by_name: string | null;
            readonly decided_by_name: string | null;
        };
        readonly FinanceDepositCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            /** @description Branch of the cash box and of the bank. */
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description Greater than zero. */
            readonly amount: string;
            /**
             * Format: date
             * @description Day of the deposit, not in the future. Its month must be open and, for dollars, the day needs an approved rate.
             */
            readonly deposit_date: string;
            /** @description Number of the deposit slip. */
            readonly reference: string;
        };
        /** @description rate_missing: the day has no approved rate for dollars. period_not_open: the month of the date is closed or was never opened. cash_day_closed: the cash box was already counted on that day or later. cash_insufficient: the box did not have that amount. conflict: anything else. */
        readonly FinanceDepositConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "rate_missing" | "period_not_open" | "cash_day_closed" | "cash_insufficient";
                readonly message: string;
            };
        };
        readonly FinanceDeposit: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "registered" | "reversed";
            readonly revision: number;
            readonly entry_id: components["schemas"]["Uuid"];
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day. Null in pesos. */
            readonly rate: string | null;
            readonly amount: string;
            /** Format: date */
            readonly deposit_date: string;
            readonly reference: string;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
        };
        readonly FinanceDepositResponse: {
            readonly data: components["schemas"]["FinanceDeposit"];
        };
        readonly FinanceDepositDetail: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "registered" | "reversed";
            readonly revision: number;
            readonly entry_id: components["schemas"]["Uuid"];
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day. Null in pesos. */
            readonly rate: string | null;
            readonly amount: string;
            /** Format: date */
            readonly deposit_date: string;
            readonly reference: string;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
            /** @description Null when nobody asked for it. */
            readonly reversal: components["schemas"]["FinanceTreasuryRequest"] | null;
            readonly registered_by_name: string | null;
        };
        readonly FinanceDepositDetailResponse: {
            readonly data: components["schemas"]["FinanceDepositDetail"];
        };
        readonly FinanceDepositPage: {
            readonly data: readonly components["schemas"]["FinanceDepositDetail"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceExpenseCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly branch_id: string;
            /** @enum {string} */
            readonly method: "cash" | "transfer";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description Greater than zero. */
            readonly amount: string;
            /**
             * Format: date
             * @description Day of the expense, not in the future. Its month must be open, cash cannot be closed on that day and, for dollars, the day needs an approved rate.
             */
            readonly expense_date: string;
            /** @enum {string} */
            readonly category: "vehicle_wash" | "souvenirs" | "fuel" | "tolls" | "parking" | "other";
            /** @description Required when category is other. */
            readonly description?: string;
            /** @description Short text saying who received the money. */
            readonly recipient: string;
            readonly reservation_id?: components["schemas"]["Uuid"];
            /** @description Required together with receipt_number unless no_receipt_reason is given. */
            readonly merchant?: string;
            /** @description Required together with merchant unless no_receipt_reason is given. */
            readonly receipt_number?: string;
            /** @description Required when there is no merchant or receipt_number; never together with them. */
            readonly no_receipt_reason?: string;
        };
        /** @description rate_missing: the day has no approved rate for dollars. period_not_open: the month of the date is closed or was never opened. cash_day_closed: the cash box was already counted on that day or later. cash_insufficient: the cash box did not have that amount. expense_receipt_repeated: another active expense already used that merchant and receipt number ignoring capitals and spaces. conflict: anything else. */
        readonly FinanceExpenseConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "rate_missing" | "period_not_open" | "cash_day_closed" | "cash_insufficient" | "expense_receipt_repeated";
                readonly message: string;
            };
        };
        readonly FinanceExpense: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "registered" | "voided";
            readonly revision: number;
            readonly entry_id: components["schemas"]["Uuid"];
            readonly branch_id: string;
            /** @enum {string} */
            readonly method: "cash" | "transfer";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day. Null in pesos. */
            readonly rate: string | null;
            readonly amount: string;
            /** Format: date */
            readonly expense_date: string;
            /** @enum {string} */
            readonly category: "vehicle_wash" | "souvenirs" | "fuel" | "tolls" | "parking" | "other";
            readonly description: string | null;
            readonly recipient: string;
            readonly reservation_id: components["schemas"]["Uuid"] | null;
            readonly reservation_code: string | null;
            readonly merchant: string | null;
            readonly receipt_number: string | null;
            readonly no_receipt_reason: string | null;
            readonly without_receipt: boolean;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
        };
        readonly FinanceExpenseResponse: {
            readonly data: components["schemas"]["FinanceExpense"];
        };
        readonly FinanceExpenseDetail: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @enum {string} */
            readonly status: "registered" | "voided";
            readonly revision: number;
            readonly entry_id: components["schemas"]["Uuid"];
            readonly branch_id: string;
            /** @enum {string} */
            readonly method: "cash" | "transfer";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day. Null in pesos. */
            readonly rate: string | null;
            readonly amount: string;
            /** Format: date */
            readonly expense_date: string;
            /** @enum {string} */
            readonly category: "vehicle_wash" | "souvenirs" | "fuel" | "tolls" | "parking" | "other";
            readonly description: string | null;
            readonly recipient: string;
            readonly reservation_id: components["schemas"]["Uuid"] | null;
            readonly reservation_code: string | null;
            readonly merchant: string | null;
            readonly receipt_number: string | null;
            readonly no_receipt_reason: string | null;
            readonly without_receipt: boolean;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
            /** @description Null when nobody asked for it. */
            readonly void: components["schemas"]["FinanceTreasuryRequest"] | null;
            readonly registered_by_name: string | null;
        };
        readonly FinanceExpenseDetailResponse: {
            readonly data: components["schemas"]["FinanceExpenseDetail"];
        };
        readonly FinanceExpensePage: {
            readonly data: readonly components["schemas"]["FinanceExpenseDetail"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceCashClosingCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /**
             * Format: date
             * @description Day that is closed: today or an earlier one.
             */
            readonly closing_date: string;
            /** @description Everything that is in the box at the end of the day. */
            readonly counted_amount: string;
        };
        /** @description cash_day_closed: that day or a later one is already closed, whatever was counted. conflict: anything else. */
        readonly FinanceCashClosingConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "cash_day_closed";
                readonly message: string;
            };
        };
        readonly FinanceCashClosing: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "closed" | "reopened";
            readonly revision: number;
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /**
             * Format: date
             * @description Day that was counted in America/Santo_Domingo.
             */
            readonly closing_date: string;
            /** @description What the person counted. */
            readonly counted_amount: string;
            /** @description Balance of the box in the ledger at the end of that day, when it was closed. */
            readonly expected_amount: string;
            /** @description Counted less expected: positive when money is left over and negative when it is missing. */
            readonly difference_amount: string;
            /**
             * @description none: the count matched. unexplained: nobody has said why it does not match. pending: a second person must decide. approved: its entry is posted. rejected: it can be explained again.
             * @enum {string}
             */
            readonly difference_status: "none" | "unexplained" | "pending" | "approved" | "rejected";
            readonly closed_by_user_id: number;
            readonly closed_at: components["schemas"]["UtcInstant"];
        };
        readonly FinanceCashClosingResponse: {
            readonly data: components["schemas"]["FinanceCashClosing"];
        };
        readonly FinanceCashClosingDetail: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "closed" | "reopened";
            readonly revision: number;
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /**
             * Format: date
             * @description Day that was counted in America/Santo_Domingo.
             */
            readonly closing_date: string;
            /** @description What the person counted. */
            readonly counted_amount: string;
            /** @description Balance of the box in the ledger at the end of that day, when it was closed. */
            readonly expected_amount: string;
            /** @description Counted less expected: positive when money is left over and negative when it is missing. */
            readonly difference_amount: string;
            /**
             * @description none: the count matched. unexplained: nobody has said why it does not match. pending: a second person must decide. approved: its entry is posted. rejected: it can be explained again.
             * @enum {string}
             */
            readonly difference_status: "none" | "unexplained" | "pending" | "approved" | "rejected";
            readonly closed_by_user_id: number;
            readonly closed_at: components["schemas"]["UtcInstant"];
            /** @description Last explanation of the difference. Null when nobody gave one. */
            readonly adjustment: components["schemas"]["FinanceTreasuryRequest"] | null;
            /** @description Null when nobody asked for it. */
            readonly reopening: components["schemas"]["FinanceTreasuryRequest"] | null;
            readonly closed_by_name: string | null;
        };
        readonly FinanceCashClosingDetailResponse: {
            readonly data: components["schemas"]["FinanceCashClosingDetail"];
        };
        readonly FinanceCashClosingPage: {
            readonly data: readonly components["schemas"]["FinanceCashClosingDetail"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceTreasuryBox: {
            readonly branch_id: string;
            /** @enum {string} */
            readonly type: "cash" | "bank";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description Today for a bank. For a cash box, its last closed day, or null when it was never closed. */
            readonly balance_date: string | null;
            /** @description Balance in the ledger at the end of balance_date. */
            readonly balance: string | null;
        };
        readonly FinanceTreasuryBoxesResponse: {
            readonly data: readonly components["schemas"]["FinanceTreasuryBox"][];
        };
        readonly FinanceTreasuryMovement: {
            readonly entry_id: components["schemas"]["Uuid"];
            readonly number: string;
            /** Format: date */
            readonly entry_date: string;
            readonly description: string;
            /** @description Reference or name written on the line. */
            readonly label: string;
            /** @description Positive when it enters. */
            readonly amount: string;
            /** @description Entry that it takes back. */
            readonly reverses_entry_id: components["schemas"]["Uuid"] | null;
        };
        readonly FinanceTreasuryMovementPage: {
            readonly data: readonly components["schemas"]["FinanceTreasuryMovement"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        /** @description Something of the statement that the ledger does not have, such as a fee or money that nobody registered. It is only a note: it posts nothing. */
        readonly FinanceBankStatementItem: {
            /** @description What it changes in the bank: positive when it entered and negative when it left. Never zero. */
            readonly amount: string;
            readonly reason: string;
        };
        readonly FinanceBankReconciliationCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            /** @description Branch of the bank. */
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /**
             * Format: date
             * @description Last day of the statement: not in the future, and later than the last closed reconciliation of the bank.
             */
            readonly statement_date: string;
            /** @description Final balance of the statement. */
            readonly statement_balance: string;
        };
        /** @description Only the fields that are sent change. At least one is required. */
        readonly FinanceBankReconciliationRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            /** Format: date */
            readonly statement_date?: string;
            readonly statement_balance?: string;
            /** @description Replaces the whole list. */
            readonly items?: readonly components["schemas"]["FinanceBankStatementItem"][];
            /** @description Entries that appear in the statement. */
            readonly mark_entry_ids?: readonly components["schemas"]["Uuid"][];
            /** @description Entries that no longer count as appearing. */
            readonly unmark_entry_ids?: readonly components["schemas"]["Uuid"][];
        };
        readonly FinanceBankReconciliationCommand: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
        };
        /** @description not_reconciled: part of the difference is still not explained, so it stays open. conflict: anything else. */
        readonly FinanceBankReconciliationConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "not_reconciled";
                readonly message: string;
            };
        };
        readonly FinanceBankReconciliation: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "open" | "closed" | "discarded";
            readonly revision: number;
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /**
             * Format: date
             * @description Last day of the statement.
             */
            readonly statement_date: string;
            /** @description Final balance of the statement. */
            readonly statement_balance: string;
            /** @description Balance of the bank in the ledger at the end of that day. Live while it is open; as it was when it was closed. */
            readonly book_balance: string;
            /** @description Sum of the movements that appear in this statement. */
            readonly marked_amount: string;
            readonly marked_count: number;
            /** @description Sum of the movements of the ledger up to that day that appear in no closed reconciliation nor in this one. */
            readonly in_transit_amount: string;
            readonly in_transit_count: number;
            readonly items: readonly components["schemas"]["FinanceBankStatementItem"][];
            /** @description Sum of the items. */
            readonly items_amount: string;
            /** @description statement_balance less book_balance, plus in_transit_amount, less items_amount. It only closes with 0.00. */
            readonly unexplained_amount: string;
            readonly opened_by_user_id: number;
            readonly opened_at: components["schemas"]["UtcInstant"];
            readonly closed_by_user_id: number | null;
            readonly closed_at: components["schemas"]["UtcInstant"] | null;
        };
        readonly FinanceBankReconciliationResponse: {
            readonly data: components["schemas"]["FinanceBankReconciliation"];
        };
        readonly FinanceBankReconciliationDetail: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "open" | "closed" | "discarded";
            readonly revision: number;
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /**
             * Format: date
             * @description Last day of the statement.
             */
            readonly statement_date: string;
            /** @description Final balance of the statement. */
            readonly statement_balance: string;
            /** @description Balance of the bank in the ledger at the end of that day. Live while it is open; as it was when it was closed. */
            readonly book_balance: string;
            /** @description Sum of the movements that appear in this statement. */
            readonly marked_amount: string;
            readonly marked_count: number;
            /** @description Sum of the movements of the ledger up to that day that appear in no closed reconciliation nor in this one. */
            readonly in_transit_amount: string;
            readonly in_transit_count: number;
            readonly items: readonly components["schemas"]["FinanceBankStatementItem"][];
            /** @description Sum of the items. */
            readonly items_amount: string;
            /** @description statement_balance less book_balance, plus in_transit_amount, less items_amount. It only closes with 0.00. */
            readonly unexplained_amount: string;
            readonly opened_by_user_id: number;
            readonly opened_at: components["schemas"]["UtcInstant"];
            readonly closed_by_user_id: number | null;
            readonly closed_at: components["schemas"]["UtcInstant"] | null;
            /** @description Null when nobody asked for it. */
            readonly reopening: components["schemas"]["FinanceTreasuryRequest"] | null;
            readonly opened_by_name: string | null;
            readonly closed_by_name: string | null;
        };
        readonly FinanceBankReconciliationDetailResponse: {
            readonly data: components["schemas"]["FinanceBankReconciliationDetail"];
        };
        readonly FinanceBankReconciliationPage: {
            readonly data: readonly components["schemas"]["FinanceBankReconciliationDetail"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinancePayableService: {
            readonly service_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly type: "transfer" | "excursion";
            /** @description Null for a service that nobody had reserved. */
            readonly reservation_id: components["schemas"]["Uuid"] | null;
            readonly reservation_code: string | null;
            readonly branch_id: string | null;
            /**
             * Format: date
             * @description Day of the service in America/Santo_Domingo.
             */
            readonly service_date: string;
            readonly description: string | null;
            /**
             * @description A no-show is only invoiced when a person chooses it, with a reason.
             * @enum {string}
             */
            readonly execution_status: "completed" | "no_show";
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string | null;
            };
            readonly currency: ("DOP" | "USD") | null;
            /** @description Agreed cost. Null until Operations settles it. */
            readonly committed_amount: string | null;
            /** @description The one to send back when the service is invoiced. */
            readonly cost_revision: number | null;
            /** @description Why it cannot be invoiced until Operations settles its cost: no agreed rate, a rate that does not price one of the ages, or several rates that fit. Null when it can. */
            readonly reason: ("cost_none" | "cost_rule_pending" | "cost_ambiguous" | "cost_out_of_range") | null;
            readonly unrated_reason?: string | null;
        };
        readonly FinancePayableServicePage: {
            readonly data: readonly components["schemas"]["FinancePayableService"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceSupplierAllocationInput: {
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly amount: string;
        };
        /** @description Positive amount already paid. Transfers require a reference. Supply each invoice once, in the same currency. Any unallocated amount remains an advance. An empty list means a full advance. */
        readonly FinanceSupplierPaymentCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @enum {string} */
            readonly method: "cash" | "transfer";
            /** Format: date */
            readonly payment_date: string;
            readonly amount: string;
            readonly reference?: string;
            readonly allocations: readonly components["schemas"]["FinanceSupplierAllocationInput"][];
        };
        /** @description The codes distinguish a missing rate, a closed day, a period that is not open and other conflicts. */
        readonly FinanceSupplierPaymentConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "rate_missing" | "period_not_open" | "cash_day_closed";
                readonly message: string;
            };
        };
        readonly FinanceSupplierPayment: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "pending" | "posted" | "rejected" | "reversed";
            readonly revision: number;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @enum {string} */
            readonly method: "cash" | "transfer";
            /** Format: date */
            readonly payment_date: string;
            readonly amount: string;
            readonly reference: string | null;
            readonly approval_id: components["schemas"]["Uuid"];
            readonly entry_id: components["schemas"]["Uuid"] | null;
            readonly entry_number: string | null;
            /** @description Approved rate of the payment day at posting. Null for pesos and before posting. */
            readonly rate: string | null;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
        };
        readonly FinanceSupplierPaymentResponse: {
            readonly data: components["schemas"]["FinanceSupplierPayment"];
        };
        readonly FinanceSupplierPaymentListItem: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "pending" | "posted" | "rejected" | "reversed";
            readonly revision: number;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @enum {string} */
            readonly method: "cash" | "transfer";
            /** Format: date */
            readonly payment_date: string;
            readonly amount: string;
            readonly reference: string | null;
            readonly approval_id: components["schemas"]["Uuid"];
            readonly entry_id: components["schemas"]["Uuid"] | null;
            readonly entry_number: string | null;
            /** @description Approved rate of the payment day at posting. Null for pesos and before posting. */
            readonly rate: string | null;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
            readonly registered_by_name: string | null;
            readonly approval: components["schemas"]["FinanceTreasuryRequest"];
            readonly reversal: components["schemas"]["FinanceTreasuryRequest"] | null;
        };
        readonly FinanceSupplierPaymentPage: {
            readonly data: readonly components["schemas"]["FinanceSupplierPaymentListItem"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceSupplierAllocation: {
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string | null;
            /** Format: date */
            readonly invoice_date: string;
            readonly invoice_total_amount: string;
            readonly amount: string;
            readonly settled_before: string;
            readonly entry_id: components["schemas"]["Uuid"] | null;
            readonly release_entry_id: components["schemas"]["Uuid"] | null;
        };
        readonly FinanceSupplierPaymentDetail: {
            readonly id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "pending" | "posted" | "rejected" | "reversed";
            readonly revision: number;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            readonly branch_id: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @enum {string} */
            readonly method: "cash" | "transfer";
            /** Format: date */
            readonly payment_date: string;
            readonly amount: string;
            readonly reference: string | null;
            readonly approval_id: components["schemas"]["Uuid"];
            readonly entry_id: components["schemas"]["Uuid"] | null;
            readonly entry_number: string | null;
            /** @description Approved rate of the payment day at posting. Null for pesos and before posting. */
            readonly rate: string | null;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
            readonly registered_by_name: string | null;
            readonly approval: components["schemas"]["FinanceTreasuryRequest"];
            readonly reversal: components["schemas"]["FinanceTreasuryRequest"] | null;
            readonly allocations: readonly components["schemas"]["FinanceSupplierAllocation"][];
        };
        readonly FinanceSupplierPaymentDetailResponse: {
            readonly data: components["schemas"]["FinanceSupplierPaymentDetail"];
        };
        /** @description An application needs an open period and sufficient balances on both documents. */
        readonly FinanceSupplierAdvanceConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "period_not_open";
                readonly message: string;
            };
        };
        readonly FinanceSupplierAdvance: {
            readonly id: components["schemas"]["Uuid"];
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string | null;
            /** Format: date */
            readonly invoice_date: string;
            readonly payment_id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly payment_date: string;
            readonly amount: string;
            /** Format: date */
            readonly application_date: string;
            readonly entry_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "applied" | "released";
            readonly revision: number;
            /** @enum {string} */
            readonly origin: "allocation" | "advance";
            readonly payment_number: string;
            readonly entry_number: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly applied_by_user_id: number;
            readonly applied_at: components["schemas"]["UtcInstant"];
            readonly release_kind: ("supplier_application_release" | "supplier_payment_reversal" | "supplier_invoice_void") | null;
            readonly release: null;
            readonly invoice_balance: string;
            readonly unapplied_amount: string;
        };
        readonly FinanceSupplierAdvanceResponse: {
            readonly data: components["schemas"]["FinanceSupplierAdvance"];
        };
        readonly FinanceSupplierAdvanceItem: {
            readonly id: components["schemas"]["Uuid"];
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string | null;
            /** Format: date */
            readonly invoice_date: string;
            readonly payment_id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly payment_date: string;
            readonly amount: string;
            /** Format: date */
            readonly application_date: string;
            readonly entry_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly status: "applied" | "released";
            readonly revision: number;
            /** @enum {string} */
            readonly origin: "allocation" | "advance";
            readonly payment_number: string;
            readonly entry_number: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly applied_by_user_id: number;
            readonly applied_at: components["schemas"]["UtcInstant"];
            readonly release_kind: ("supplier_application_release" | "supplier_payment_reversal" | "supplier_invoice_void") | null;
            readonly release: components["schemas"]["FinanceTreasuryRequest"] | null;
            readonly applied_by_name: string | null;
            readonly invoice_balance: string;
            readonly unapplied_amount: string;
        };
        readonly FinanceSupplierAdvancePage: {
            readonly data: readonly components["schemas"]["FinanceSupplierAdvanceItem"][];
            readonly page: number;
            readonly has_more: boolean;
            /** @description Current unapplied amount of the selected posted payment or outstanding balance of the selected registered invoice. Zero for inactive documents. */
            readonly remaining_amount: string;
        };
        readonly FinanceSupplierApplication: {
            readonly id: components["schemas"]["Uuid"];
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly invoice_number: string | null;
            /** Format: date */
            readonly invoice_date: string;
            readonly payment_id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly payment_date: string;
            readonly payment_amount: string;
            readonly amount: string;
            /** Format: date */
            readonly application_date: string;
            readonly entry_id: components["schemas"]["Uuid"];
        };
        readonly FinanceSupplierApplicationsResponse: {
            readonly data: readonly components["schemas"]["FinanceSupplierApplication"][];
        };
        readonly FinancePendingCashResponse: {
            readonly data: {
                readonly pending: boolean;
            };
        };
        readonly FinanceSupplierInvoiceLineInput: {
            readonly service_id: components["schemas"]["Uuid"];
            /** @description What the supplier charges for this service. */
            readonly amount: string;
            /** @description The one of the list. Another one means that the cost changed since then. */
            readonly cost_revision: number;
            /** @description As the list said. True includes a no-show, which always needs a second person. */
            readonly no_show: boolean;
        };
        /** @description Either number or without_document. The lines add up to total_amount. The reason goes when a service differs from what was agreed or was a no-show, or there is no document, and only then. */
        readonly FinanceSupplierInvoiceCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly supplier_id: components["schemas"]["Uuid"];
            /** @description Unique for the supplier, whatever its capitals and spaces. */
            readonly number?: string;
            /**
             * @description The supplier gave no document.
             * @constant
             */
            readonly without_document?: true;
            /**
             * Format: date
             * @description Accounting day of the debt. Not in the future.
             */
            readonly invoice_date: string;
            /**
             * @description The one that was agreed.
             * @enum {string}
             */
            readonly currency: "DOP" | "USD";
            readonly total_amount: string;
            readonly lines: readonly components["schemas"]["FinanceSupplierInvoiceLineInput"][];
            readonly reason?: string;
        };
        /** @description invoice_number_repeated: the supplier already has a standing invoice with that number. service_invoiced: a service is in another standing invoice. service_changed: the status, the supplier or the cost of a service is not the one of the list. rate_missing: the day has no approved rate for dollars. period_not_open: the month of the date is closed or was never opened. conflict: anything else. */
        readonly FinanceSupplierInvoiceConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "rate_missing" | "period_not_open" | "invoice_number_repeated" | "service_invoiced" | "service_changed";
                readonly message: string;
            };
        };
        readonly FinanceSupplierInvoice: {
            readonly id: components["schemas"]["Uuid"];
            /**
             * @description pending waits for a second person and owes nothing yet; registered is a debt; rejected and voided free the number and the services.
             * @enum {string}
             */
            readonly status: "pending" | "registered" | "rejected" | "voided";
            readonly revision: number;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            /** @description The one of the supplier. Null when it gave no document. */
            readonly number: string | null;
            /** Format: date */
            readonly invoice_date: string;
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day of the invoice. Null in pesos and until it is registered. */
            readonly rate: string | null;
            readonly service_count: number;
            /** @description What Operations had committed when the invoice was registered. It never changes. */
            readonly committed_amount: string;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            /** @description Base minus committed. Positive when the supplier charges more. */
            readonly difference_amount: string;
            /** @description Some service differs from what was agreed or was a no-show, or there is no document. */
            readonly needs_approval: boolean;
            /** @description Request that a second person decides. Null when none was needed. */
            readonly approval_id: components["schemas"]["Uuid"] | null;
            readonly entry_id: components["schemas"]["Uuid"] | null;
            /** @description Number of the entry of the debt. Null until it is registered. */
            readonly entry_number: string | null;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
        };
        readonly FinanceSupplierInvoiceResponse: {
            readonly data: components["schemas"]["FinanceSupplierInvoice"];
        };
        readonly FinanceSupplierInvoiceListItem: {
            readonly id: components["schemas"]["Uuid"];
            /**
             * @description pending waits for a second person and owes nothing yet; registered is a debt; rejected and voided free the number and the services.
             * @enum {string}
             */
            readonly status: "pending" | "registered" | "rejected" | "voided";
            readonly revision: number;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            /** @description The one of the supplier. Null when it gave no document. */
            readonly number: string | null;
            /** Format: date */
            readonly invoice_date: string;
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day of the invoice. Null in pesos and until it is registered. */
            readonly rate: string | null;
            readonly service_count: number;
            /** @description What Operations had committed when the invoice was registered. It never changes. */
            readonly committed_amount: string;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            /** @description Base minus committed. Positive when the supplier charges more. */
            readonly difference_amount: string;
            /** @description Some service differs from what was agreed or was a no-show, or there is no document. */
            readonly needs_approval: boolean;
            /** @description Request that a second person decides. Null when none was needed. */
            readonly approval_id: components["schemas"]["Uuid"] | null;
            readonly entry_id: components["schemas"]["Uuid"] | null;
            /** @description Number of the entry of the debt. Null until it is registered. */
            readonly entry_number: string | null;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
            /** @description Null when it was what was agreed. */
            readonly approval: components["schemas"]["FinanceTreasuryRequest"] | null;
            /** @description Last request to void it. Null when nobody asked for it. */
            readonly void: components["schemas"]["FinanceTreasuryRequest"] | null;
            readonly registered_by_name: string | null;
        };
        readonly FinanceSupplierInvoicePage: {
            readonly data: readonly components["schemas"]["FinanceSupplierInvoiceListItem"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceSupplierInvoiceLine: {
            readonly service_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly type: "transfer" | "excursion";
            /** @description Null for a service that nobody had reserved. */
            readonly reservation_id: components["schemas"]["Uuid"] | null;
            readonly reservation_code: string | null;
            readonly branch_id: string | null;
            /**
             * Format: date
             * @description Day of the service in America/Santo_Domingo.
             */
            readonly service_date: string;
            readonly description: string | null;
            readonly no_show: boolean;
            readonly cost_revision: number;
            readonly committed_amount: string;
            /** @description What the supplier charges for this service. */
            readonly base_amount: string;
            /**
             * @description Provisional until the accountant confirms the tax.
             * @enum {string}
             */
            readonly tax_treatment: "exempt";
            readonly tax_amount: string;
            readonly total_amount: string;
            /** @description What Operations says differently today. The invoice does not change. */
            readonly changes: readonly ("withdrawn" | "supplier" | "service_date" | "execution_status" | "cost")[];
        };
        readonly FinanceSupplierInvoiceDetail: {
            readonly id: components["schemas"]["Uuid"];
            /**
             * @description pending waits for a second person and owes nothing yet; registered is a debt; rejected and voided free the number and the services.
             * @enum {string}
             */
            readonly status: "pending" | "registered" | "rejected" | "voided";
            readonly revision: number;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            /** @description The one of the supplier. Null when it gave no document. */
            readonly number: string | null;
            /** Format: date */
            readonly invoice_date: string;
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description The approved one of the day of the invoice. Null in pesos and until it is registered. */
            readonly rate: string | null;
            readonly service_count: number;
            /** @description What Operations had committed when the invoice was registered. It never changes. */
            readonly committed_amount: string;
            readonly base_amount: string;
            readonly tax_amount: string;
            readonly total_amount: string;
            /** @description Base minus committed. Positive when the supplier charges more. */
            readonly difference_amount: string;
            /** @description Some service differs from what was agreed or was a no-show, or there is no document. */
            readonly needs_approval: boolean;
            /** @description Request that a second person decides. Null when none was needed. */
            readonly approval_id: components["schemas"]["Uuid"] | null;
            readonly entry_id: components["schemas"]["Uuid"] | null;
            /** @description Number of the entry of the debt. Null until it is registered. */
            readonly entry_number: string | null;
            readonly registered_by_user_id: number;
            readonly registered_at: components["schemas"]["UtcInstant"];
            /** @description Null when it was what was agreed. */
            readonly approval: components["schemas"]["FinanceTreasuryRequest"] | null;
            /** @description Last request to void it. Null when nobody asked for it. */
            readonly void: components["schemas"]["FinanceTreasuryRequest"] | null;
            readonly registered_by_name: string | null;
            /** @description Why approving it now would be a conflict. Only while it is pending. */
            readonly obstacles: readonly ("rate_missing" | "period_not_open" | "branch_not_provisioned" | "ledger_not_provisioned")[];
            readonly lines: readonly components["schemas"]["FinanceSupplierInvoiceLine"][];
        };
        readonly FinanceSupplierInvoiceDetailResponse: {
            readonly data: components["schemas"]["FinanceSupplierInvoiceDetail"];
        };
        readonly FinanceSupplierInvoiceException: {
            readonly invoice_id: components["schemas"]["Uuid"];
            readonly number: string | null;
            readonly service_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly type: "transfer" | "excursion";
            /** @description Null for a service that nobody had reserved. */
            readonly reservation_id: components["schemas"]["Uuid"] | null;
            readonly reservation_code: string | null;
            readonly description: string | null;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            /** @description What Operations says differently today. The invoice does not change. */
            readonly differences: readonly ("withdrawn" | "supplier" | "service_date" | "execution_status" | "cost")[];
            readonly invoiced: {
                readonly supplier_id: components["schemas"]["Uuid"];
                /** Format: date */
                readonly service_date: string;
                /** @enum {string} */
                readonly execution_status: "completed" | "no_show";
                /** @enum {string} */
                readonly currency: "DOP" | "USD";
                readonly committed_amount: string;
            };
            /** @description Null when the service no longer exists. */
            readonly current: {
                readonly supplier_id: components["schemas"]["Uuid"] | null;
                /** Format: date */
                readonly service_date: string;
                /** @enum {string} */
                readonly execution_status: "pending" | "in_progress" | "completed" | "no_show";
                readonly currency: ("DOP" | "USD") | null;
                readonly committed_amount: string | null;
            } | null;
        };
        readonly FinanceSupplierInvoiceExceptionPage: {
            readonly data: readonly components["schemas"]["FinanceSupplierInvoiceException"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceSupplierInvoiceBalance: {
            readonly invoice_id: components["schemas"]["Uuid"];
            /** @description The one of the supplier. Null when it gave no document. */
            readonly number: string | null;
            /** @description Number of the entry of the registered debt. */
            readonly entry_number: string;
            /** Format: date */
            readonly invoice_date: string;
            /** @description Null when the invoice joins services of several branches. */
            readonly branch_id: string | null;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly total_amount: string;
            readonly paid_amount: string;
            /** @description Proposed in payments awaiting approval. Not deducted from balance. */
            readonly pending_amount: string;
            /** @description Total less paid. Never negative. */
            readonly balance: string;
            /** @enum {string} */
            readonly status: "open" | "settled";
            readonly registered_by_user_id: number;
        };
        readonly FinanceSupplierInvoiceBalancePage: {
            readonly data: readonly components["schemas"]["FinanceSupplierInvoiceBalance"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinancePayablesAgingRow: {
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly days_0_30: string;
            readonly days_31_60: string;
            readonly days_61_90: string;
            readonly days_over_90: string;
            readonly total: string;
        };
        readonly FinancePayablesAgingPage: {
            readonly data: readonly components["schemas"]["FinancePayablesAgingRow"][];
            readonly page: number;
            readonly has_more: boolean;
            /** @description Of every supplier, by currency. */
            readonly totals: readonly components["schemas"]["FinancePayablesAgingTotal"][];
            /**
             * Format: date
             * @description Today in America/Santo_Domingo.
             */
            readonly as_of: string;
        };
        readonly FinanceSupplierStatementMovement: {
            /** @enum {string} */
            readonly type: "invoice" | "invoice_void" | "payment" | "payment_reversal";
            /** @description Supplier invoice or supplier payment. */
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            /** @description Supplier invoice number or payment reference. Null when absent. */
            readonly document: string | null;
            /** Format: date */
            readonly date: string;
            /** @description Positive when more is owed to the supplier. */
            readonly amount: string;
            /** @description What was owed to the supplier after it. Negative when an unapplied advance remains. */
            readonly balance: string;
        };
        readonly FinanceSupplierStatementPage: {
            readonly data: readonly components["schemas"]["FinanceSupplierStatementMovement"][];
            readonly page: number;
            readonly has_more: boolean;
            readonly supplier: {
                readonly id: components["schemas"]["Uuid"];
                readonly name: string;
            };
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            readonly summary: {
                readonly invoiced: string;
                readonly voided: string;
                /** @description Without the reversed payments. */
                readonly paid: string;
                /** @description Invoiced less voided and paid. */
                readonly balance: string;
                /** @description Open balance of the registered supplier invoices. */
                readonly payable: string;
                /** @description Paid and not applied to any invoice: remaining advance in favor of the operator. */
                readonly unapplied: string;
            };
        };
        readonly FinanceApprovalRequest: {
            readonly id: components["schemas"]["Uuid"];
            /** @description Action that needs a second person, such as period_reopening. */
            readonly kind: string;
            readonly subject_id: components["schemas"]["Uuid"];
            readonly subject_revision: number;
            /** @description What is being approved. The month, for a reopening. */
            readonly subject: string;
            readonly reason: string;
            /** @enum {string} */
            readonly status: "pending" | "approved" | "rejected";
            readonly requested_by_user_id: number;
            readonly requested_at: components["schemas"]["UtcInstant"];
            readonly decided_by_user_id: number | null;
            readonly decided_at: components["schemas"]["UtcInstant"] | null;
            readonly revision: number;
        };
        readonly FinanceApprovalRequestResponse: {
            readonly data: components["schemas"]["FinanceApprovalRequest"];
        };
        readonly FinanceApprovalListItem: {
            readonly id: components["schemas"]["Uuid"];
            /** @description Action that needs a second person, such as period_reopening. */
            readonly kind: string;
            readonly subject_id: components["schemas"]["Uuid"];
            readonly subject_revision: number;
            /** @description What is being approved. The month, for a reopening. */
            readonly subject: string;
            readonly reason: string;
            /** @enum {string} */
            readonly status: "pending" | "approved" | "rejected";
            readonly requested_by_user_id: number;
            readonly requested_at: components["schemas"]["UtcInstant"];
            readonly decided_by_user_id: number | null;
            readonly decided_at: components["schemas"]["UtcInstant"] | null;
            readonly revision: number;
            readonly requested_by_name: string | null;
            readonly decided_by_name: string | null;
        };
        readonly FinanceApprovalPage: {
            readonly data: readonly components["schemas"]["FinanceApprovalListItem"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceDecision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            /** @enum {string} */
            readonly decision: "approved" | "rejected";
        };
        readonly FinanceExchangeRate: {
            readonly id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly rate_date: string;
            /** @constant */
            readonly currency: "USD";
            /** @description Pesos per dollar with eight exact decimals. */
            readonly rate: string;
            /** @enum {string} */
            readonly status: "proposed" | "approved";
            readonly revision: number;
        };
        readonly FinanceExchangeRateResponse: {
            readonly data: components["schemas"]["FinanceExchangeRate"];
        };
        readonly FinanceExchangeRatePage: {
            readonly data: readonly components["schemas"]["FinanceExchangeRate"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceExchangeRateCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            /**
             * Format: date
             * @description Accounting day in America/Santo_Domingo.
             */
            readonly rate_date: string;
            /** @description Pesos per dollar, above zero and with up to eight decimals. A number is rejected. */
            readonly rate: string;
        };
        readonly FinanceExchangeRateRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            /** @description Pesos per dollar, above zero and with up to eight decimals. A number is rejected. */
            readonly rate: string;
        };
        readonly FinanceApproval: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
        };
        readonly FinanceExchangeRateChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly action: "proposed" | "revised" | "approved";
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["FinanceExchangeRate"] | null;
            readonly after: components["schemas"]["FinanceExchangeRate"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly FinanceExchangeRateHistoryPage: {
            readonly data: readonly components["schemas"]["FinanceExchangeRateChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceEntryLine: {
            readonly account: {
                readonly role: string | null;
                readonly code: string | null;
                readonly name: string;
            };
            readonly label: string;
            /** @description Pesos. */
            readonly debit: string;
            /** @description Pesos. */
            readonly credit: string;
            /** @description Currency of the entry. Negative on the credit side. */
            readonly amount: string;
        };
        readonly FinanceEntry: {
            readonly id: components["schemas"]["Uuid"];
            readonly number: string;
            readonly journal: string;
            readonly branch_id: string | null;
            /** Format: date */
            readonly entry_date: string;
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description Approved rate of the entry date. Null for an entry in pesos. */
            readonly rate_id: components["schemas"]["Uuid"] | null;
            readonly rate: string | null;
            readonly description: string;
            readonly lines: readonly components["schemas"]["FinanceEntryLine"][];
        };
        readonly FinanceEntryResponse: {
            readonly data: components["schemas"]["FinanceEntry"];
        };
        readonly FinanceEntryPage: {
            readonly data: readonly components["schemas"]["FinanceEntry"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly FinanceTrialBalanceTotals: {
            /** @description Signed pesos before from (positive debit, negative credit). */
            readonly opening_balance: string;
            /** @description Pesos in range. */
            readonly debit: string;
            /** @description Pesos in range. */
            readonly credit: string;
            /** @description Signed pesos up to to (positive debit, negative credit). */
            readonly closing_balance: string;
        };
        readonly FinanceTrialBalanceRow: {
            readonly account: {
                readonly role: string | null;
                readonly code: string | null;
                readonly name: string;
            };
            /** @description Signed pesos before from (positive debit, negative credit). */
            readonly opening_balance: string;
            /** @description Pesos in range. */
            readonly debit: string;
            /** @description Pesos in range. */
            readonly credit: string;
            /** @description Signed pesos up to to (positive debit, negative credit). */
            readonly closing_balance: string;
        };
        readonly FinanceTrialBalance: {
            /** Format: date */
            readonly from: string;
            /** Format: date */
            readonly to: string;
            /**
             * @description All trial balance amounts are in pesos (DOP).
             * @constant
             */
            readonly currency: "DOP";
            /** @description True when total debits equal total credits and opening/closing totals are zero. */
            readonly balanced: boolean;
            readonly rows: readonly components["schemas"]["FinanceTrialBalanceRow"][];
            readonly totals: components["schemas"]["FinanceTrialBalanceTotals"];
        };
        readonly FinanceTrialBalanceResponse: {
            readonly data: components["schemas"]["FinanceTrialBalance"];
        };
        readonly FinanceReportAccount: {
            readonly role: string | null;
            readonly code: string | null;
            readonly name: string;
            /** @description Signed pesos according to the section convention; negative when the account has a contrary balance. */
            readonly amount: string;
        };
        readonly FinanceReportSection: {
            readonly accounts: readonly components["schemas"]["FinanceReportAccount"][];
            /** @description Sum of account amounts in this section in pesos (DOP). */
            readonly subtotal: string;
        };
        readonly FinanceIncomeStatement: {
            /** Format: date */
            readonly from: string;
            /** Format: date */
            readonly to: string;
            /**
             * @description All income statement amounts are in pesos (DOP).
             * @constant
             */
            readonly currency: "DOP";
            /** @description Revenue accounts (account_type = income); positive on credit. */
            readonly income: components["schemas"]["FinanceReportSection"];
            /** @description Direct cost accounts (account_type = expense_direct_cost); positive on debit and subtracted in gross_profit. */
            readonly direct_cost: components["schemas"]["FinanceReportSection"];
            /** @description income.subtotal minus direct_cost.subtotal. */
            readonly gross_profit: string;
            /** @description Operating and depreciation expense accounts (expense, expense_depreciation); positive on debit and subtracted in net_income. */
            readonly other_expenses: components["schemas"]["FinanceReportSection"];
            /** @description Other income and differences (account_type = income_other, including exchange and cash differences); positive on credit and added in net_income. */
            readonly other_income: components["schemas"]["FinanceReportSection"];
            /** @description gross_profit minus other_expenses.subtotal plus other_income.subtotal. */
            readonly net_income: string;
            /** @description Accounts whose account_type does not fit balance sheet or income statement sections (debit minus credit). */
            readonly unclassified: components["schemas"]["FinanceReportSection"];
        };
        readonly FinanceIncomeStatementResponse: {
            readonly data: components["schemas"]["FinanceIncomeStatement"];
        };
        readonly FinanceBalanceSheetEquity: {
            readonly accounts: readonly components["schemas"]["FinanceReportAccount"][];
            /** @description Calculated accumulated result up to as_of (credit minus debit of all income and expense accounts), not a ledger account. */
            readonly accumulated_result: {
                /** @constant */
                readonly calculated: true;
                readonly amount: string;
            };
            /** @description Sum of equity accounts plus accumulated_result.amount in pesos (DOP). */
            readonly subtotal: string;
        };
        readonly FinanceBalanceSheet: {
            /** Format: date */
            readonly as_of: string;
            /**
             * @description All balance sheet amounts are in pesos (DOP).
             * @constant
             */
            readonly currency: "DOP";
            /** @description True when assets.subtotal equals liabilities_and_equity. */
            readonly balanced: boolean;
            /** @description Asset accounts (asset_* types); positive on debit. */
            readonly assets: components["schemas"]["FinanceReportSection"];
            /** @description Liability accounts (liability_* types); positive on credit. */
            readonly liabilities: components["schemas"]["FinanceReportSection"];
            /** @description Equity accounts (equity, equity_unaffected) plus calculated accumulated_result; positive on credit. */
            readonly equity: components["schemas"]["FinanceBalanceSheetEquity"];
            /** @description liabilities.subtotal plus equity.subtotal. */
            readonly liabilities_and_equity: string;
            /** @description Accounts whose account_type does not fit any section (debit minus credit). */
            readonly unclassified: components["schemas"]["FinanceReportSection"];
        };
        readonly FinanceBalanceSheetResponse: {
            readonly data: components["schemas"]["FinanceBalanceSheet"];
        };
        readonly FinanceCashFlowSummary: {
            /** @description Book-value cash and bank balance in pesos (DOP) strictly before from. */
            readonly opening_balance: string;
            /** @description Business inflows in pesos (DOP) during [from, to], net of inflow reversals. */
            readonly inflows: string;
            /** @description Business outflows in pesos (DOP) during [from, to], net of outflow reversals. */
            readonly outflows: string;
            /** @description Net internal transfers between own cash boxes and banks in pesos (DOP); always zero when balanced. */
            readonly transfers: string;
            /** @description Book-value cash and bank balance in pesos (DOP) at to. */
            readonly closing_balance: string;
        };
        readonly FinanceCashFlowReason: {
            /** @enum {string} */
            readonly reason: "customer_receipts" | "supplier_payments" | "expenses" | "cash_differences" | "other";
            /** @description Inflows in pesos (DOP), net of reversals of original inflows. */
            readonly inflows: string;
            /** @description Outflows in pesos (DOP), net of reversals of original outflows. */
            readonly outflows: string;
            /** @description inflows minus outflows in pesos (DOP). */
            readonly net: string;
        };
        readonly FinanceCashFlowBox: {
            readonly branch_id: string;
            /** @enum {string} */
            readonly type: "cash" | "bank";
            /** @enum {string} */
            readonly currency: "DOP" | "USD";
            /** @description Opening balance in the box currency. */
            readonly opening_balance: string;
            /** @description Business inflows in the box currency. */
            readonly inflows: string;
            /** @description Business outflows in the box currency. */
            readonly outflows: string;
            /** @description Net internal transfers in the box currency. */
            readonly transfers: string;
            /** @description Closing balance in the box currency. */
            readonly closing_balance: string;
            /** @description Book value of opening balance in pesos (DOP). */
            readonly book_opening_balance: string;
            /** @description Book value of business inflows in pesos (DOP). */
            readonly book_inflows: string;
            /** @description Book value of business outflows in pesos (DOP). */
            readonly book_outflows: string;
            /** @description Book value of net internal transfers in pesos (DOP). */
            readonly book_transfers: string;
            /** @description Book value of closing balance in pesos (DOP). */
            readonly book_closing_balance: string;
        };
        readonly FinanceCashFlow: {
            /** Format: date */
            readonly from: string;
            /** Format: date */
            readonly to: string;
            readonly branch_id: string | null;
            /**
             * @description Currency of summary and reason totals (book value in pesos).
             * @constant
             */
            readonly currency: "DOP";
            /** @description True when opening + inflows - outflows = closing, transfers = 0, reasons and boxes reconcile, and closing_balance matches cash accounts on the balance sheet at to. */
            readonly balanced: boolean;
            readonly summary: components["schemas"]["FinanceCashFlowSummary"];
            readonly reasons: readonly components["schemas"]["FinanceCashFlowReason"][];
            readonly boxes: readonly components["schemas"]["FinanceCashFlowBox"][];
        };
        readonly FinanceCashFlowResponse: {
            readonly data: components["schemas"]["FinanceCashFlow"];
        };
        readonly FinanceEntriesExportRequest: {
            readonly operation_id: components["schemas"]["Uuid"];
            /**
             * Format: date
             * @description First day included.
             */
            readonly from: string;
            /**
             * Format: date
             * @description Last day included, at most 366 days from from.
             */
            readonly to: string;
            /** @description Optional journal role filter. */
            readonly journal?: string;
        };
        /** @description export_too_large: the range exceeds the maximum number of exported lines; choose a shorter range. conflict: idempotency mismatch. */
        readonly FinanceEntriesExportConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "export_too_large";
                readonly message: string;
            };
        };
        readonly ExcursionSeasonInput: {
            /**
             * Format: date
             * @description Date between 2000-01-01 and 2099-12-31.
             */
            readonly starts_on: string;
            /** @description Exclusive end date between 2000-01-01 and 2099-12-31. */
            readonly ends_on?: string | null;
        };
        readonly ExcursionSeason: {
            /**
             * Format: date
             * @description Date between 2000-01-01 and 2099-12-31.
             */
            readonly starts_on: string;
            /** @description Exclusive end date between 2000-01-01 and 2099-12-31. */
            readonly ends_on: string | null;
        };
        readonly ExcursionShiftInput: {
            readonly id?: components["schemas"]["Uuid"] | null;
            readonly name: string;
            readonly departure_time: string;
            readonly active: boolean;
        };
        readonly ExcursionShift: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly departure_time: string;
            readonly active: boolean;
        };
        readonly ExcursionActiveShift: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly departure_time: string;
        };
        readonly ExcursionSupplierRef: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string | null;
        };
        /** @enum {string} */
        readonly ExcursionUnavailabilityReason: "inactive" | "weekday" | "out_of_season" | "closed_date" | "children_not_allowed" | "infants_not_allowed" | "below_minimum" | "above_maximum" | "no_active_shift";
        readonly ExcursionSnapshot: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly description: string | null;
            readonly active: boolean;
            readonly duration_minutes: number | null;
            readonly transport_included: boolean;
            readonly children_allowed: boolean;
            readonly infants_allowed: boolean;
            readonly min_passengers: number | null;
            readonly max_passengers: number | null;
            readonly weekdays: readonly number[];
            readonly seasons: readonly components["schemas"]["ExcursionSeason"][];
            readonly closed_dates: readonly string[];
            readonly shifts: readonly components["schemas"]["ExcursionShift"][];
            readonly revision: number;
            readonly supplier_ids?: readonly components["schemas"]["Uuid"][];
        };
        readonly Excursion: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly description: string | null;
            readonly active: boolean;
            readonly duration_minutes: number | null;
            readonly transport_included: boolean;
            readonly children_allowed: boolean;
            readonly infants_allowed: boolean;
            readonly min_passengers: number | null;
            readonly max_passengers: number | null;
            readonly weekdays: readonly number[];
            readonly seasons: readonly components["schemas"]["ExcursionSeason"][];
            readonly closed_dates: readonly string[];
            readonly shifts: readonly components["schemas"]["ExcursionShift"][];
            readonly revision: number;
            readonly supplier_ids?: readonly components["schemas"]["Uuid"][];
            readonly suppliers?: readonly components["schemas"]["ExcursionSupplierRef"][];
        };
        readonly ExcursionCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly name: string;
            readonly description?: string | null;
            readonly active: boolean;
            readonly duration_minutes?: number | null;
            readonly transport_included: boolean;
            readonly children_allowed: boolean;
            readonly infants_allowed: boolean;
            readonly min_passengers?: number | null;
            readonly max_passengers?: number | null;
            readonly weekdays: readonly number[];
            readonly seasons: readonly components["schemas"]["ExcursionSeasonInput"][];
            readonly closed_dates: readonly string[];
            readonly shifts: readonly components["schemas"]["ExcursionShiftInput"][];
            readonly supplier_ids: readonly components["schemas"]["Uuid"][];
        };
        readonly ExcursionRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly name: string;
            readonly description: string | null;
            readonly active: boolean;
            readonly duration_minutes: number | null;
            readonly transport_included: boolean;
            readonly children_allowed: boolean;
            readonly infants_allowed: boolean;
            readonly min_passengers: number | null;
            readonly max_passengers: number | null;
            readonly weekdays: readonly number[];
            readonly seasons: readonly components["schemas"]["ExcursionSeasonInput"][];
            readonly closed_dates: readonly string[];
            readonly shifts: readonly components["schemas"]["ExcursionShiftInput"][];
            readonly supplier_ids: readonly components["schemas"]["Uuid"][];
        };
        readonly ExcursionResponse: {
            readonly data: components["schemas"]["Excursion"];
        };
        readonly ExcursionPage: {
            readonly data: readonly components["schemas"]["Excursion"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ExcursionChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["ExcursionSnapshot"] | null;
            readonly after: components["schemas"]["ExcursionSnapshot"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly ExcursionHistoryPage: {
            readonly data: readonly components["schemas"]["ExcursionChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ExcursionAvailability: {
            readonly excursion_id: components["schemas"]["Uuid"];
            /**
             * Format: date
             * @description Date between 2000-01-01 and 2099-12-31.
             */
            readonly date: string;
            readonly available: boolean;
            readonly reasons: readonly components["schemas"]["ExcursionUnavailabilityReason"][];
            readonly shifts: readonly components["schemas"]["ExcursionActiveShift"][];
        };
        readonly ExcursionAvailabilityResponse: {
            readonly data: components["schemas"]["ExcursionAvailability"];
        };
        readonly ExcursionPickupSnapshot: {
            readonly id: components["schemas"]["Uuid"];
            readonly excursion_id: components["schemas"]["Uuid"];
            readonly place_id: components["schemas"]["Uuid"];
            readonly shift_id: components["schemas"]["Uuid"] | null;
            readonly pickup_time: string;
            readonly location: string;
            readonly instructions: string | null;
            readonly active: boolean;
            readonly revision: number;
            readonly supplier_id?: components["schemas"]["Uuid"] | null;
        };
        readonly ExcursionPickup: {
            readonly id: components["schemas"]["Uuid"];
            readonly excursion_id: components["schemas"]["Uuid"];
            readonly place_id: components["schemas"]["Uuid"];
            readonly place_name: string | null;
            readonly shift_id: components["schemas"]["Uuid"] | null;
            readonly shift_name: string | null;
            readonly shift_departure_time: string | null;
            readonly pickup_time: string;
            readonly location: string;
            readonly instructions: string | null;
            readonly active: boolean;
            readonly revision: number;
            readonly supplier_id?: components["schemas"]["Uuid"] | null;
            readonly supplier_name?: string | null;
        };
        readonly ExcursionPickupCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly place_id: components["schemas"]["Uuid"];
            readonly shift_id?: components["schemas"]["Uuid"] | null;
            readonly supplier_id?: components["schemas"]["Uuid"] | null;
            readonly pickup_time: string;
            readonly location: string;
            readonly instructions?: string | null;
            readonly active: boolean;
        };
        readonly ExcursionPickupRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly place_id: components["schemas"]["Uuid"];
            readonly shift_id: components["schemas"]["Uuid"] | null;
            readonly supplier_id: components["schemas"]["Uuid"] | null;
            readonly pickup_time: string;
            readonly location: string;
            readonly instructions: string | null;
            readonly active: boolean;
        };
        readonly ExcursionPickupResponse: {
            readonly data: components["schemas"]["ExcursionPickup"];
        };
        readonly ExcursionPickupResolutionResponse: {
            readonly data: components["schemas"]["ExcursionPickup"] | null;
        };
        readonly ExcursionPickupPage: {
            readonly data: readonly components["schemas"]["ExcursionPickup"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ExcursionPickupChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["ExcursionPickupSnapshot"] | null;
            readonly after: components["schemas"]["ExcursionPickupSnapshot"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly ExcursionPickupHistoryPage: {
            readonly data: readonly components["schemas"]["ExcursionPickupChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ExcursionConflict: {
            readonly error: {
                /** @constant */
                readonly code: "conflict";
                readonly message: string;
            };
        };
        /**
         * Format: date-time
         * @description Instant projected in America/Santo_Domingo.
         */
        readonly OperationBusinessInstant: string;
        /**
         * Format: date-time
         * @description RFC 3339 instant with mandatory timezone offset.
         */
        readonly OperationInstantInput: string;
        /** @enum {string} */
        readonly OperationNoShowChannel: "phone" | "whatsapp" | "email" | "agency" | "in_person";
        /** @enum {string} */
        readonly OperationNoShowResult: "no_answer" | "unreachable" | "left_message" | "contacted";
        readonly OperationNoShowContactAttemptInput: {
            readonly channel: components["schemas"]["OperationNoShowChannel"];
            readonly attempted_at: components["schemas"]["OperationInstantInput"];
            readonly result: components["schemas"]["OperationNoShowResult"];
        };
        readonly OperationNoShowContactAttempt: {
            readonly channel: components["schemas"]["OperationNoShowChannel"];
            readonly attempted_at: components["schemas"]["OperationBusinessInstant"];
            readonly result: components["schemas"]["OperationNoShowResult"];
        };
        readonly OperationNoShowInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly arrived_at: components["schemas"]["OperationInstantInput"];
            readonly wait_ended_at: components["schemas"]["OperationInstantInput"];
            readonly contact_attempts: readonly components["schemas"]["OperationNoShowContactAttemptInput"][];
            readonly reason: string;
        };
        readonly OperationNoShow: {
            readonly arrived_at: components["schemas"]["OperationBusinessInstant"];
            readonly wait_ended_at: components["schemas"]["OperationBusinessInstant"];
            readonly wait_minutes: number;
            readonly contact_attempts: readonly components["schemas"]["OperationNoShowContactAttempt"][];
            readonly reason: string;
            readonly recorded_at: components["schemas"]["OperationBusinessInstant"];
        };
        readonly OperationNoShowEventEvidence: {
            readonly arrived_at: components["schemas"]["OperationBusinessInstant"];
            readonly wait_ended_at: components["schemas"]["OperationBusinessInstant"];
            readonly wait_minutes: number;
            readonly contact_attempts: readonly components["schemas"]["OperationNoShowContactAttempt"][];
        };
        readonly OperationStop: {
            readonly id: components["schemas"]["Uuid"];
            readonly position: number;
            /** @enum {string} */
            readonly stop_type: "pickup" | "dropoff";
            readonly place_name: string | null;
        };
        /** @description The ids are present only when the assignment was made by id; the names are the ones at that moment. */
        readonly OperationAssignmentOwn: {
            /** @constant */
            readonly kind: "own";
            readonly driver_name: string;
            readonly vehicle_label: string;
            readonly driver_id?: components["schemas"]["Uuid"];
            readonly vehicle_id?: components["schemas"]["Uuid"];
        };
        readonly OperationAssignmentSupplier: {
            /** @constant */
            readonly kind: "supplier";
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly supplier_name: string | null;
            readonly driver_name: string | null;
            readonly vehicle_label: string | null;
        };
        readonly OperationAssignmentFleetInput: {
            /** @constant */
            readonly kind: "own";
            readonly driver_id: components["schemas"]["Uuid"];
            readonly vehicle_id: components["schemas"]["Uuid"];
        };
        readonly OperationAssignmentSupplierInput: {
            /** @constant */
            readonly kind: "supplier";
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly driver_name?: string | null;
            readonly vehicle_label?: string | null;
        };
        readonly OperationAssignInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly assignment: components["schemas"]["OperationAssignmentFleetInput"] | components["schemas"]["OperationAssignmentSupplierInput"] | null;
            readonly reason?: string | null;
            /** @description False when omitted. Accepts another open service of the same driver or vehicle less than overlap_minutes away. Needs a reason too, never lifts another block and is ignored when there is no overlap. Allowed only when assigning by driver_id and vehicle_id. */
            readonly accept_overlap?: boolean;
        };
        readonly OperationTransitionInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            /** @enum {string} */
            readonly target_status: "pending" | "in_progress" | "completed";
            readonly reason?: string | null;
        };
        readonly OperationRouteReviewInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly reason?: string | null;
            /** @description False when omitted. Accepts another open service of the same driver or vehicle less than overlap_minutes away. Needs a reason too, never lifts another block and is ignored when there is no overlap. */
            readonly accept_overlap?: boolean;
        };
        /** @description Transfer that a reservation route originated. */
        readonly OperationTransferService: {
            /** @description Why the service was withdrawn from active operations. Null while it is active. A withdrawn service keeps its last assignment and the schedule it had when withdrawn. unplanned_linked: an unplanned service performs this route, so its own mission is no longer dispatched. */
            readonly closed_cause: ("route_removed" | "reservation_suspended" | "reservation_cancelled" | "unplanned_linked") | null;
            readonly id: components["schemas"]["Uuid"];
            readonly mission_id: components["schemas"]["Uuid"];
            readonly revision: number;
            readonly reservation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly type: "transfer";
            readonly route_id: components["schemas"]["Uuid"];
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly code: string;
            readonly holder_name: string;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly language: string | null;
            readonly phone: string | null;
            readonly flight: string | null;
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly origin_name: string | null;
            readonly destination_name: string | null;
            readonly scheduled_at: components["schemas"]["OperationBusinessInstant"];
            /** Format: date */
            readonly business_date: string;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @enum {string} */
            readonly planning_status: "unassigned" | "assigned";
            /** @enum {string} */
            readonly execution_status: "pending" | "in_progress" | "completed" | "no_show";
            readonly route_changed: boolean;
            readonly assignment: components["schemas"]["OperationAssignmentOwn"] | components["schemas"]["OperationAssignmentSupplier"] | null;
            readonly no_show: components["schemas"]["OperationNoShow"] | null;
            readonly stops: readonly components["schemas"]["OperationStop"][];
            readonly attention: readonly ("unassigned" | "route_changed" | "resource_conflict" | "next_60" | "next_120" | "overdue")[];
            readonly as_of: components["schemas"]["OperationBusinessInstant"];
            readonly kind: components["schemas"]["TransferRouteKind"];
            readonly lead_name: string;
            readonly closed: boolean;
            /** @constant */
            readonly origin: "reservation";
            readonly unplanned: null;
        };
        readonly OperationExcursionPickup: {
            readonly lodging_id: components["schemas"]["Uuid"] | null;
            readonly lodging_name: string | null;
            readonly time: string | null;
            readonly location: string | null;
            readonly instructions: string | null;
            readonly pending: boolean;
        };
        readonly OperationExcursionService: {
            /** @description Why the service was withdrawn from active operations. Null while it is active. A withdrawn service keeps its last assignment and the schedule it had when withdrawn. */
            readonly closed_cause: ("route_removed" | "reservation_suspended" | "reservation_cancelled") | null;
            readonly id: components["schemas"]["Uuid"];
            readonly mission_id: components["schemas"]["Uuid"];
            readonly revision: number;
            readonly reservation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly type: "excursion";
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly code: string;
            readonly holder_name: string;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly language: string | null;
            readonly phone: string | null;
            readonly excursion_id: components["schemas"]["Uuid"];
            readonly excursion_name: string;
            readonly shift_id: components["schemas"]["Uuid"];
            readonly shift_name: string;
            readonly shift_time: string;
            readonly pickup: components["schemas"]["OperationExcursionPickup"];
            readonly details: string | null;
            readonly scheduled_at: components["schemas"]["OperationBusinessInstant"];
            /** Format: date */
            readonly business_date: string;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @enum {string} */
            readonly planning_status: "unassigned" | "assigned";
            /** @enum {string} */
            readonly execution_status: "pending" | "in_progress" | "completed" | "no_show";
            readonly route_changed: boolean;
            readonly closed: boolean;
            readonly assignment: components["schemas"]["OperationAssignmentSupplier"] | null;
            readonly no_show: components["schemas"]["OperationNoShow"] | null;
            readonly attention: readonly ("unassigned" | "route_changed" | "resource_conflict" | "next_60" | "next_120" | "overdue")[];
            readonly as_of: components["schemas"]["OperationBusinessInstant"];
            /** @constant */
            readonly origin: "reservation";
        };
        /** @description Discriminated by type and origin. Only an unplanned service without a reservation has null reservation_id, route_id, code and holder_name. */
        readonly OperationService: components["schemas"]["OperationTransferService"] | components["schemas"]["OperationRegularizedService"] | components["schemas"]["OperationUnregularizedService"] | components["schemas"]["OperationExcursionService"];
        /** @description available=false states explicitly that there is no evidence. */
        readonly OperationUnplannedEvidence: {
            /** @constant */
            readonly available: true;
            readonly kinds: readonly ("voucher" | "email" | "message" | "document" | "verbal")[];
            readonly note: string | null;
        } | {
            /** @constant */
            readonly available: false;
            readonly kinds: readonly ("voucher" | "email" | "message" | "document" | "verbal")[];
            readonly note: string | null;
        };
        readonly OperationUnplannedDetails: {
            /** @description What was declared when the service was recorded. It never changes. */
            readonly declared: {
                readonly lead_name: string;
                readonly adults: number;
                readonly children: number;
                readonly infants: number;
                readonly origin_name: string | null;
                readonly destination_name: string | null;
                readonly scheduled_at: components["schemas"]["OperationBusinessInstant"];
                /** @enum {string} */
                readonly mode: "private" | "shared";
                readonly flight: string | null;
                readonly phone: string | null;
                readonly language: string | null;
                readonly internal_note: string | null;
            };
            /** @description True once execution has left pending: declared, not the reservation, is what was operated. */
            readonly declared_applies: boolean;
            /** @description Declared data that differs from the reservation. Empty without a reservation. */
            readonly differences: readonly ("origin" | "destination" | "scheduled_at" | "passengers")[];
            readonly claimed_agency: {
                readonly name: string;
                /** @constant */
                readonly verified: false;
            } | null;
            /** @description Who authorized the service and why, as recorded by a dispatcher. Provisional policy. */
            readonly authorization: {
                readonly authorized_by: string;
                readonly reason: string;
            };
            readonly evidence: components["schemas"]["OperationUnplannedEvidence"];
            /** @description Administrative follow-up, independent from execution. It has its own revision. */
            readonly regularization: {
                /** @enum {string} */
                readonly status: "pending" | "investigating" | "regularized" | "rejected";
                readonly resolution: string | null;
                readonly revision: number;
            };
        };
        /** @description Unplanned service regularized by a reservation route. The top-level data is that of the reservation. While pending, that is what will be performed; once started or completed, unplanned.declared is what was performed. */
        readonly OperationRegularizedService: {
            /** @description Why the service was withdrawn from active operations. Null while it is active. A withdrawn service keeps its last assignment and the schedule it had when withdrawn. */
            readonly closed_cause: ("route_removed" | "reservation_suspended" | "reservation_cancelled") | null;
            readonly id: components["schemas"]["Uuid"];
            readonly mission_id: components["schemas"]["Uuid"];
            readonly revision: number;
            readonly reservation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly type: "transfer";
            readonly route_id: components["schemas"]["Uuid"];
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly code: string;
            readonly holder_name: string;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly language: string | null;
            readonly phone: string | null;
            readonly flight: string | null;
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly origin_name: string | null;
            readonly destination_name: string | null;
            readonly scheduled_at: components["schemas"]["OperationBusinessInstant"];
            /** Format: date */
            readonly business_date: string;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @enum {string} */
            readonly planning_status: "unassigned" | "assigned";
            /** @enum {string} */
            readonly execution_status: "pending" | "in_progress" | "completed" | "no_show";
            readonly route_changed: boolean;
            readonly assignment: components["schemas"]["OperationAssignmentOwn"] | components["schemas"]["OperationAssignmentSupplier"] | null;
            readonly no_show: components["schemas"]["OperationNoShow"] | null;
            readonly stops: readonly components["schemas"]["OperationStop"][];
            readonly attention: readonly ("unassigned" | "route_changed" | "resource_conflict" | "next_60" | "next_120" | "overdue")[];
            readonly as_of: components["schemas"]["OperationBusinessInstant"];
            readonly kind: components["schemas"]["TransferRouteKind"];
            readonly lead_name: string;
            readonly closed: boolean;
            /** @enum {string} */
            readonly origin: "go_show" | "agency_urgent";
            readonly unplanned: components["schemas"]["OperationUnplannedDetails"];
        };
        /** @description Unplanned service without a reservation. The top-level data is what was declared. It has no reservation, route, code or holder, and none is made up. unregularized stays while its regularization is pending or investigating, even if the service is completed. */
        readonly OperationUnregularizedService: {
            /** @description Why the service was withdrawn from active operations. Null while it is active. A withdrawn service keeps its last assignment and the schedule it had when withdrawn. */
            readonly closed_cause: "unplanned_rejected" | null;
            readonly id: components["schemas"]["Uuid"];
            readonly mission_id: components["schemas"]["Uuid"];
            readonly revision: number;
            readonly reservation_id: null;
            /** @constant */
            readonly type: "transfer";
            readonly route_id: null;
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly code: null;
            readonly holder_name: null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly language: string | null;
            readonly phone: string | null;
            readonly flight: string | null;
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly origin_name: string | null;
            readonly destination_name: string | null;
            readonly scheduled_at: components["schemas"]["OperationBusinessInstant"];
            /** Format: date */
            readonly business_date: string;
            readonly public_notes: null;
            readonly internal_notes: string | null;
            /** @enum {string} */
            readonly planning_status: "unassigned" | "assigned";
            /** @enum {string} */
            readonly execution_status: "pending" | "in_progress" | "completed" | "no_show";
            readonly route_changed: boolean;
            readonly assignment: components["schemas"]["OperationAssignmentOwn"] | components["schemas"]["OperationAssignmentSupplier"] | null;
            readonly no_show: components["schemas"]["OperationNoShow"] | null;
            readonly stops: readonly components["schemas"]["OperationStop"][];
            readonly attention: readonly ("unassigned" | "route_changed" | "resource_conflict" | "unregularized" | "next_60" | "next_120" | "overdue")[];
            readonly as_of: components["schemas"]["OperationBusinessInstant"];
            readonly kind: components["schemas"]["TransferRouteKind"];
            readonly lead_name: string;
            readonly closed: boolean;
            /** @enum {string} */
            readonly origin: "go_show" | "agency_urgent";
            readonly unplanned: components["schemas"]["OperationUnplannedDetails"];
        };
        readonly OperationUnplannedService: components["schemas"]["OperationRegularizedService"] | components["schemas"]["OperationUnregularizedService"];
        readonly OperationUnplannedServiceResponse: {
            readonly data: components["schemas"]["OperationUnplannedService"];
        };
        readonly OperationUnplannedServicePage: {
            readonly data: readonly components["schemas"]["OperationUnplannedService"][];
            readonly page: number;
            readonly has_more: boolean;
            readonly as_of: components["schemas"]["OperationBusinessInstant"];
        };
        /** @description At least one passenger and two different active places. */
        readonly OperationUnplannedServiceInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            /** @enum {string} */
            readonly origin: "go_show" | "agency_urgent";
            readonly lead_name: string;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly origin_id: components["schemas"]["Uuid"];
            readonly destination_id: components["schemas"]["Uuid"];
            readonly scheduled_at: components["schemas"]["OperationInstantInput"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly flight: string | null;
            readonly phone: string | null;
            readonly language: string | null;
            /** @description Agency that the person claims to have. Stored as an unverified statement. */
            readonly claimed_agency_name: string | null;
            readonly internal_note: string | null;
            readonly authorized_by: string;
            readonly authorization_reason: string;
            readonly evidence: components["schemas"]["OperationUnplannedEvidence"];
        };
        readonly OperationRegularizationInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            /** @constant */
            readonly target_status: "investigating";
            readonly reason: string;
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            /** @constant */
            readonly target_status: "regularized";
            readonly reason: string;
            readonly route_id: components["schemas"]["Uuid"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            /** @constant */
            readonly target_status: "rejected";
            readonly reason: string;
            readonly resolution: string;
        };
        readonly OperationRegularizationState: {
            /** @enum {string} */
            readonly status: "pending" | "investigating" | "regularized" | "rejected";
            readonly resolution: string | null;
            readonly route_id: components["schemas"]["Uuid"] | null;
            readonly reservation_id: components["schemas"]["Uuid"] | null;
            readonly revision: number;
        };
        readonly OperationRegularizationEvent: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly reason: string;
            readonly before: components["schemas"]["OperationRegularizationState"] | null;
            readonly after: components["schemas"]["OperationRegularizationState"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly OperationRegularizationEventPage: {
            readonly data: readonly components["schemas"]["OperationRegularizationEvent"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly OperationServiceResponse: {
            readonly data: components["schemas"]["OperationService"];
        };
        /** @description Services of the day in each indicator, with every filter applied except indicator itself. A service may count in several. next_60 and next_120 exclude each other: up to 60 minutes, and from 60 to 120. */
        readonly OperationDayIndicators: {
            readonly unassigned: number;
            readonly route_changed: number;
            readonly resource_conflict: number;
            readonly unregularized: number;
            readonly next_60: number;
            readonly next_120: number;
            readonly overdue: number;
            readonly no_show: number;
            readonly unplanned: number;
        };
        readonly OperationAssignee: {
            /** @enum {string} */
            readonly kind: "driver" | "supplier" | "vehicle";
            readonly id: components["schemas"]["Uuid"];
            readonly name: string | null;
        };
        readonly OperationDayPage: {
            readonly data: readonly components["schemas"]["OperationService"][];
            readonly page: number;
            readonly has_more: boolean;
            readonly as_of: components["schemas"]["OperationBusinessInstant"];
            /** @description Null with closed=true: withdrawn services raise no indicators. */
            readonly indicators: components["schemas"]["OperationDayIndicators"] | null;
            /** @description Drivers, vehicles and suppliers assigned by id to any service of the day in scope, whatever the filters. Assignments written by hand have no id and are not listed. */
            readonly assignees: readonly components["schemas"]["OperationAssignee"][];
        };
        readonly OperationServicePage: {
            readonly data: readonly components["schemas"]["OperationService"][];
            readonly page: number;
            readonly has_more: boolean;
            readonly as_of: components["schemas"]["OperationBusinessInstant"];
        };
        /**
         * @example {
         *       "kind": "supplier",
         *       "supplier_id": "00000000-0000-4000-8000-000000000010",
         *       "supplier_name": "Transporte Caribe",
         *       "driver_name": null,
         *       "vehicle_label": null
         *     }
         * @example {
         *       "kind": "own",
         *       "driver_name": "Juan Pérez",
         *       "vehicle_label": "Hyundai H1",
         *       "supplier_name": null
         *     }
         * @example {
         *       "kind": "own",
         *       "driver_name": "Juan Pérez",
         *       "vehicle_label": "Hyundai H1",
         *       "supplier_name": null,
         *       "driver_id": "00000000-0000-4000-8000-000000000011",
         *       "vehicle_id": "00000000-0000-4000-8000-000000000012"
         *     }
         * @example {
         *       "kind": "supplier",
         *       "supplier_id": "00000000-0000-4000-8000-000000000099",
         *       "supplier_name": null,
         *       "driver_name": null,
         *       "vehicle_label": null
         *     }
         */
        readonly OperationEventAssignment: {
            /** @constant */
            readonly kind: "own";
            readonly driver_name: string;
            readonly vehicle_label: string;
            readonly supplier_name: null;
            readonly driver_id?: components["schemas"]["Uuid"];
            readonly vehicle_id?: components["schemas"]["Uuid"];
        } | components["schemas"]["OperationAssignmentSupplier"] | null;
        readonly OperationEventMissionState: {
            /** @enum {string} */
            readonly planning_status: "unassigned" | "assigned";
            /** @enum {string} */
            readonly execution_status: "pending" | "in_progress" | "completed" | "no_show";
            readonly route_changed: boolean;
            readonly assignment: components["schemas"]["OperationEventAssignment"];
            readonly revision: number;
            readonly closed: boolean;
            /**
             * @description Present only in the event that accepted an overlap.
             * @constant
             */
            readonly overlap_accepted?: true;
        };
        readonly OperationMissionEvent: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly mission_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly event_type: "mission_created" | "route_changed" | "route_reviewed" | "assigned" | "unassigned" | "execution_transition" | "route_removed" | "reservation_suspended" | "reservation_cancelled" | "reservation_reactivated" | "no_show_recorded" | "unplanned_linked" | "unplanned_unlinked" | "unplanned_rejected" | "unplanned_reopened";
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly reason: string | null;
            readonly changed_fields: readonly ("origin" | "destination" | "scheduled_at" | "mode" | "passengers" | "flight" | "lead_name" | "excursion" | "service_date" | "shift" | "lodging" | "pickup" | "supplier" | "details")[];
            readonly before: components["schemas"]["OperationEventMissionState"] | null;
            readonly after: components["schemas"]["OperationEventMissionState"];
            readonly evidence: components["schemas"]["OperationNoShowEventEvidence"] | null;
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        /** @description What the cost was worked out for. Null once released. */
        readonly OperationServiceCostBasis: {
            /** Format: date */
            readonly date: string;
            /** @enum {string} */
            readonly kind: "arrival" | "departure" | "interport" | "local";
            readonly origin_id: components["schemas"]["Uuid"];
            readonly destination_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
        } | {
            /** Format: date */
            readonly date: string;
            readonly excursion_id: components["schemas"]["Uuid"];
            readonly shift_id: components["schemas"]["Uuid"];
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            /** @description Units sold. Absent when the sale is not by unit. */
            readonly units?: {
                readonly name: string;
                readonly count: number;
            };
        } | null;
        readonly OperationServiceCostLine: {
            /** @enum {string} */
            readonly concept: "adult" | "child" | "infant" | "service" | "group" | "unit";
            readonly quantity: number;
            /** @description Null when the rate does not declare the amount. */
            readonly unit_amount: string | null;
            readonly subtotal: string | null;
        };
        readonly OperationServiceCostCandidate: {
            readonly rate_id: components["schemas"]["Uuid"];
            readonly rate_revision: number;
            /** @enum {string} */
            readonly charge_unit: "service" | "person" | "group" | "unit";
            /** @description Vehicle or unit of the rate. */
            readonly name: string | null;
            /** @enum {string} */
            readonly currency: "USD" | "DOP";
            readonly amount: string | null;
        };
        readonly OperationServiceCost: {
            /** @description Position in the cost history of the service, from 1. */
            readonly revision: number;
            /**
             * @description agreed is the only one with an amount. rule_pending: the rate does not price one of the ages. ambiguous: several rates fit and none is chosen. none: no agreed rate. released: the service stopped having a supplier.
             * @enum {string}
             */
            readonly status: "agreed" | "rule_pending" | "ambiguous" | "none" | "released";
            readonly supplier_id: components["schemas"]["Uuid"] | null;
            readonly supplier_name: string | null;
            readonly service_date: string | null;
            readonly rate_id: components["schemas"]["Uuid"] | null;
            readonly rate_revision: number | null;
            readonly currency: ("USD" | "DOP") | null;
            readonly amount: string | null;
            readonly basis: components["schemas"]["OperationServiceCostBasis"];
            readonly lines: readonly components["schemas"]["OperationServiceCostLine"][];
            /** @description Every fitting rate while the status is ambiguous. */
            readonly candidates: readonly components["schemas"]["OperationServiceCostCandidate"][];
            readonly committed_at: components["schemas"]["UtcInstant"];
            readonly actor_name: string | null;
            /** @description Only for rates by unit: the units sold of that same unit, or the fewest that carry every passenger. */
            readonly quantity_source: ("sold" | "minimum") | null;
            /** @description Whether somebody chose the rate instead of being worked out. */
            readonly chosen: boolean;
            readonly reason: string | null;
        };
        readonly OperationServiceCostChoice: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly rate_id: components["schemas"]["Uuid"];
            /** @description Required to replace a cost that already has an amount. */
            readonly reason?: string | null;
        };
        readonly OperationServiceCostResponse: {
            readonly data: components["schemas"]["OperationServiceCost"];
        };
        readonly OperationServiceCostOptionsResponse: {
            readonly data: {
                /** @description Current cost revision, 0 without history. */
                readonly revision: number;
                readonly rates: readonly components["schemas"]["OperationServiceCostCandidate"][];
            };
        };
        readonly OperationServiceCostPage: {
            readonly data: readonly components["schemas"]["OperationServiceCost"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly OperationSupplierService: {
            readonly service_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly type: "transfer" | "excursion";
            readonly reservation_id: components["schemas"]["Uuid"] | null;
            readonly route_id: components["schemas"]["Uuid"] | null;
            readonly branch_id: string | null;
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly supplier_name: string | null;
            /** @description Null without a reservation. */
            readonly code: string | null;
            /** @description Null in an excursion. */
            readonly origin_name: string | null;
            /** @description Null in an excursion. */
            readonly destination_name: string | null;
            /** @description Null in a transfer. */
            readonly excursion_name: string | null;
            /** @description Null in a transfer. */
            readonly shift_name: string | null;
            /** Format: date */
            readonly service_date: string;
            /** @enum {string} */
            readonly execution_status: "pending" | "in_progress" | "completed" | "no_show";
            /** @constant */
            readonly withdrawn: false;
            readonly cost: {
                /**
                 * @description agreed is the only one with an amount. rule_pending: the rate does not price one of the ages. ambiguous: several rates fit and none is chosen. none: no agreed rate.
                 * @enum {string}
                 */
                readonly status: "agreed" | "rule_pending" | "ambiguous" | "none";
                /** @description Null for a supplier assigned before costs were recorded. */
                readonly revision: number | null;
                readonly rate_id: components["schemas"]["Uuid"] | null;
                readonly rate_revision: number | null;
                readonly currency: ("USD" | "DOP") | null;
                readonly amount: string | null;
                readonly committed_at: components["schemas"]["UtcInstant"] | null;
                readonly unrated_reason?: string | null;
            };
        };
        readonly OperationSupplierServicePage: {
            readonly data: readonly components["schemas"]["OperationSupplierService"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly OperationEventPage: {
            readonly data: readonly components["schemas"]["OperationMissionEvent"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly OperationSupplier: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly unrated?: boolean;
        };
        readonly OperationSupplierList: {
            readonly data: readonly components["schemas"]["OperationSupplier"][];
        };
        /**
         * @description resource_overlap needs accept_overlap and a reason; every other code blocks the assignment.
         * @enum {string}
         */
        readonly OperationResourceReason: "resource_inactive" | "resource_unavailable" | "license_expired" | "capacity_exceeded" | "resource_overlap";
        /** @description Half-open period: the resource is available again exactly at ends_at. */
        readonly OperationUnavailability: {
            readonly starts_at: components["schemas"]["OperationBusinessInstant"];
            readonly ends_at: components["schemas"]["OperationBusinessInstant"];
            /** @description Short reason. Always present for vehicles and for dispatch readers; omitted on driver records and history for memberships without operations.dispatch. */
            readonly reason?: string;
        };
        readonly OperationUnavailabilityInput: {
            readonly starts_at: components["schemas"]["ReservationInstantInput"];
            readonly ends_at: components["schemas"]["ReservationInstantInput"];
            readonly reason: string;
        };
        readonly OperationDriver: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            /** @description Phone number (`null` when none is registered). Omitted for memberships without operations.dispatch. */
            readonly phone?: string | null;
            readonly languages: readonly string[];
            readonly license_expires_on: string | null;
            readonly active: boolean;
            readonly unavailability: readonly components["schemas"]["OperationUnavailability"][];
            readonly revision: number;
        };
        readonly OperationDriverCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly name: string;
            readonly phone: string | null;
            readonly languages: readonly string[];
            readonly license_expires_on: string | null;
            readonly active: boolean;
            readonly unavailability: readonly components["schemas"]["OperationUnavailabilityInput"][];
        };
        readonly OperationDriverRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly name: string;
            readonly phone: string | null;
            readonly languages: readonly string[];
            readonly license_expires_on: string | null;
            readonly active: boolean;
            readonly unavailability: readonly components["schemas"]["OperationUnavailabilityInput"][];
        };
        readonly OperationDriverResponse: {
            readonly data: components["schemas"]["OperationDriver"];
        };
        readonly OperationDriverPage: {
            readonly data: readonly components["schemas"]["OperationDriver"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly OperationDriverChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["OperationDriver"] | null;
            readonly after: components["schemas"]["OperationDriver"];
            /** @description Dispatch-only fields that changed in this revision. Present only for memberships without operations.dispatch when an omitted field changed. */
            readonly restricted_changes?: readonly ("phone" | "unavailability_reason")[];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly OperationDriverHistoryPage: {
            readonly data: readonly components["schemas"]["OperationDriverChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly OperationVehicle: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly plate: string | null;
            readonly vehicle_type: string;
            readonly passenger_capacity: number;
            readonly luggage_capacity: number | null;
            readonly active: boolean;
            readonly unavailability: readonly components["schemas"]["OperationUnavailability"][];
            readonly revision: number;
        };
        readonly OperationVehicleCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly name: string;
            readonly plate: string | null;
            readonly vehicle_type: string;
            readonly passenger_capacity: number;
            readonly luggage_capacity: number | null;
            readonly active: boolean;
            readonly unavailability: readonly components["schemas"]["OperationUnavailabilityInput"][];
        };
        readonly OperationVehicleRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly name: string;
            readonly plate: string | null;
            readonly vehicle_type: string;
            readonly passenger_capacity: number;
            readonly luggage_capacity: number | null;
            readonly active: boolean;
            readonly unavailability: readonly components["schemas"]["OperationUnavailabilityInput"][];
        };
        readonly OperationVehicleResponse: {
            readonly data: components["schemas"]["OperationVehicle"];
        };
        readonly OperationVehiclePage: {
            readonly data: readonly components["schemas"]["OperationVehicle"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly OperationVehicleChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["OperationVehicle"] | null;
            readonly after: components["schemas"]["OperationVehicle"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly OperationVehicleHistoryPage: {
            readonly data: readonly components["schemas"]["OperationVehicleChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly OperationDriverOption: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly languages: readonly string[];
            /** @enum {string} */
            readonly eligibility: "eligible" | "reason_required" | "blocked";
            readonly reasons: readonly components["schemas"]["OperationResourceReason"][];
            readonly warnings: readonly "license_missing"[];
        };
        readonly OperationVehicleOption: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly plate: string | null;
            readonly vehicle_type: string;
            readonly passenger_capacity: number;
            readonly luggage_capacity: number | null;
            /** @enum {string} */
            readonly eligibility: "eligible" | "reason_required" | "blocked";
            readonly reasons: readonly components["schemas"]["OperationResourceReason"][];
            readonly warnings: readonly "license_missing"[];
        };
        readonly OperationMissionResources: {
            readonly mission_id: components["schemas"]["Uuid"];
            readonly revision: number;
            readonly scheduled_at: components["schemas"]["OperationBusinessInstant"];
            readonly passengers: number;
            readonly overlap_minutes: number;
            readonly drivers: readonly components["schemas"]["OperationDriverOption"][];
            readonly vehicles: readonly components["schemas"]["OperationVehicleOption"][];
        };
        readonly OperationMissionResourcesResponse: {
            readonly data: components["schemas"]["OperationMissionResources"];
        };
        readonly OperationConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "invalid_transition" | "resource_inactive" | "resource_unavailable" | "license_expired" | "capacity_exceeded" | "resource_overlap" | "route_not_linkable" | "route_date_mismatch" | "supplier_rate_reason_required";
                readonly message: string;
            };
        };
        /**
         * Format: date-time
         * @description Instant projected in America/Santo_Domingo.
         */
        readonly ReservationBusinessInstant: string;
        /**
         * Format: date-time
         * @description RFC 3339 instant with mandatory timezone offset whose America/Santo_Domingo business date is between 2000-01-01 and 2099-12-31.
         */
        readonly ReservationInstantInput: string;
        readonly ReservationRateChoiceCreate: {
            /** @constant */
            readonly choice: "authorized";
            readonly id: components["schemas"]["Uuid"];
            readonly revision: number;
        } | {
            /** @constant */
            readonly choice: "pending";
        };
        readonly ReservationRateChoiceRevision: {
            /** @constant */
            readonly choice: "authorized";
            readonly id: components["schemas"]["Uuid"];
            readonly revision: number;
        } | {
            /** @constant */
            readonly choice: "pending";
        } | {
            /** @constant */
            readonly choice: "keep";
        };
        /** @enum {string} */
        readonly TransferRouteKind: "arrival" | "departure" | "interport" | "local";
        /** @description Null overrides inherit from the header. Passenger overrides must be supplied as three integers or left unset. */
        readonly ReservationRouteInput: {
            readonly origin_id: components["schemas"]["Uuid"];
            readonly destination_id: components["schemas"]["Uuid"];
            readonly scheduled_at: components["schemas"]["ReservationInstantInput"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly flight?: string | null;
            /** @description Flight departure of a departure route, never before scheduled_at, which is its pickup. Other route kinds reject it. */
            readonly flight_departure_at?: components["schemas"]["ReservationInstantInput"] | null;
            readonly rate: components["schemas"]["ReservationRateChoiceCreate"];
            readonly lead_name?: string | null;
            readonly adults?: number | null;
            readonly children?: number | null;
            readonly infants?: number | null;
        };
        /** @description Null overrides inherit from the header. Passenger overrides must be supplied as three integers or three nulls. */
        readonly ReservationRouteRevisionInput: {
            readonly origin_id: components["schemas"]["Uuid"];
            readonly destination_id: components["schemas"]["Uuid"];
            readonly scheduled_at: components["schemas"]["ReservationInstantInput"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly flight: string | null;
            /** @description Flight departure of a departure route, never before scheduled_at, which is its pickup. Other route kinds reject it. Required when the saved route already has one, so it is never dropped silently. */
            readonly flight_departure_at?: components["schemas"]["ReservationInstantInput"] | null;
            readonly rate: components["schemas"]["ReservationRateChoiceRevision"];
            readonly lead_name: string | null;
            readonly adults: number | null;
            readonly children: number | null;
            readonly infants: number | null;
            /** @description Existing route on this reservation. Omit to add a route. */
            readonly id?: components["schemas"]["Uuid"];
        };
        readonly ReservationFrozenRate: {
            readonly id: components["schemas"]["Uuid"];
            readonly revision: number;
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared. */
            readonly infant_amount: string | null;
            /** @enum {string} */
            readonly charge_unit: "service" | "person";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            readonly vehicle: string;
            readonly max_passengers: number;
        };
        readonly ReservationExcursionRateChoiceCreate: {
            /** @constant */
            readonly choice: "authorized";
            readonly id: components["schemas"]["Uuid"];
            readonly revision: number;
            /** @description Only for unit rates. Defaults to the fewest units that carry every passenger and cannot be lower. */
            readonly units?: number;
        } | {
            /** @constant */
            readonly choice: "pending";
        };
        readonly ReservationExcursionRateChoiceRevision: {
            /** @constant */
            readonly choice: "authorized";
            readonly id: components["schemas"]["Uuid"];
            readonly revision: number;
            /** @description Only for unit rates. Defaults to the fewest units that carry every passenger and cannot be lower. */
            readonly units?: number;
        } | {
            /** @constant */
            readonly choice: "pending";
        } | {
            /** @constant */
            readonly choice: "keep";
        };
        readonly ReservationFrozenExcursionRate: {
            readonly id: components["schemas"]["Uuid"];
            readonly revision: number;
            /**
             * @description person charges each passenger by age. group charges once for up to max_passengers. unit charges each unit of unit_capacity.
             * @enum {string}
             */
            readonly charge_unit: "person" | "group" | "unit";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            /**
             * @description Amount per adult, per group or per unit, depending on charge_unit.
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** @description Required for group rates and null otherwise. */
            readonly max_passengers: number | null;
            /** @description Required for unit rates and null otherwise, for example a vehicle or a buggy. */
            readonly unit_name: string | null;
            /** @description Passengers carried by each unit. Required for unit rates and null otherwise. */
            readonly unit_capacity: number | null;
            /** @description Units charged. Present for unit rates and null otherwise. */
            readonly units: number | null;
        };
        readonly ReservationRouteSnapshot: {
            readonly id: components["schemas"]["Uuid"];
            readonly origin_id: components["schemas"]["Uuid"];
            readonly destination_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly scheduled_at: components["schemas"]["ReservationBusinessInstant"];
            /** Format: date */
            readonly business_date: string;
            readonly flight: string | null;
            /** @description Flight departure of a departure route. scheduled_at is its pickup. */
            readonly flight_departure_at: components["schemas"]["ReservationBusinessInstant"] | null;
            readonly zone_id: components["schemas"]["Uuid"] | null;
            /** @enum {string} */
            readonly rate_status: "authorized" | "pending";
            readonly rate: components["schemas"]["ReservationFrozenRate"] | null;
            /** @description 0.00 is a free total. Null means there is no amount yet. */
            readonly total: string | null;
            /** @enum {string} */
            readonly total_status: "calculated" | "rule_pending" | "rate_pending";
            readonly kind: components["schemas"]["TransferRouteKind"];
            readonly lead_name: string | null;
            readonly adults: number | null;
            readonly children: number | null;
            readonly infants: number | null;
            readonly effective: {
                readonly lead_name: string;
                readonly adults: number;
                readonly children: number;
                readonly infants: number;
            };
        };
        readonly ReservationRoute: {
            readonly id: components["schemas"]["Uuid"];
            readonly origin_id: components["schemas"]["Uuid"];
            readonly origin_name: string | null;
            readonly destination_id: components["schemas"]["Uuid"];
            readonly destination_name: string | null;
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly scheduled_at: components["schemas"]["ReservationBusinessInstant"];
            /** Format: date */
            readonly business_date: string;
            readonly flight: string | null;
            /** @description Flight departure of a departure route. scheduled_at is its pickup. */
            readonly flight_departure_at: components["schemas"]["ReservationBusinessInstant"] | null;
            readonly zone_id: components["schemas"]["Uuid"] | null;
            /** @enum {string} */
            readonly rate_status: "authorized" | "pending";
            readonly rate: components["schemas"]["ReservationFrozenRate"] | null;
            /** @description 0.00 is a free total. Null means there is no amount yet. */
            readonly total: string | null;
            /** @enum {string} */
            readonly total_status: "calculated" | "rule_pending" | "rate_pending";
            readonly kind: components["schemas"]["TransferRouteKind"];
            readonly lead_name: string | null;
            readonly adults: number | null;
            readonly children: number | null;
            readonly infants: number | null;
            readonly effective: {
                readonly lead_name: string;
                readonly adults: number;
                readonly children: number;
                readonly infants: number;
            };
        };
        readonly ReservationExcursionInput: {
            readonly excursion_id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly service_date: string;
            readonly shift_id: components["schemas"]["Uuid"];
            readonly lodging_id?: components["schemas"]["Uuid"] | null;
            /** @description Internal. Omit to preserve the supplier on edit. Null clears the assignment. */
            readonly supplier_id?: components["schemas"]["Uuid"] | null;
            readonly details?: string | null;
            readonly pickup: {
                readonly time: string | null;
                readonly location: string | null;
            };
            readonly rate: components["schemas"]["ReservationExcursionRateChoiceCreate"];
            readonly supplier_reason?: string;
        };
        readonly ReservationExcursionRevisionInput: {
            readonly excursion_id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly service_date: string;
            readonly shift_id: components["schemas"]["Uuid"];
            readonly lodging_id?: components["schemas"]["Uuid"] | null;
            /** @description Internal. Omit to preserve the supplier on edit. Null clears the assignment. */
            readonly supplier_id?: components["schemas"]["Uuid"] | null;
            readonly details?: string | null;
            readonly pickup: {
                readonly time: string | null;
                readonly location: string | null;
            };
            readonly rate: components["schemas"]["ReservationExcursionRateChoiceRevision"];
            readonly supplier_reason?: string;
        };
        readonly ReservationExcursionPickup: {
            readonly time: string | null;
            readonly location: string | null;
            readonly instructions: string | null;
            readonly pending: boolean;
            readonly configuration_id: components["schemas"]["Uuid"] | null;
            readonly configuration_revision: number | null;
            readonly configured_time: string | null;
            readonly configured_location: string | null;
            readonly time_overridden: boolean;
            readonly location_overridden: boolean;
        };
        readonly ReservationExcursionSnapshot: {
            readonly excursion_id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly service_date: string;
            readonly shift_id: components["schemas"]["Uuid"];
            readonly lodging_id: components["schemas"]["Uuid"] | null;
            readonly details: string | null;
            readonly excursion_name: string;
            readonly shift_name: string;
            readonly shift_time: string;
            readonly pickup: components["schemas"]["ReservationExcursionPickup"];
            /** @enum {string} */
            readonly rate_status: "authorized" | "pending";
            readonly rate: components["schemas"]["ReservationFrozenExcursionRate"] | null;
            /** @description Frozen breakdown of the total. Empty while the rate is pending. */
            readonly lines: readonly components["schemas"]["ExcursionRateQuoteLine"][];
            /** @description 0.00 is a free total. Null means there is no amount yet. */
            readonly total: string | null;
            /** @enum {string} */
            readonly total_status: "calculated" | "rule_pending" | "rate_pending";
            /** @description Internal. Omit to preserve the supplier on edit. Null clears the assignment. */
            readonly supplier_id?: components["schemas"]["Uuid"] | null;
        };
        readonly ReservationSnapshot: components["schemas"]["TransferReservationSnapshot"] | components["schemas"]["ExcursionReservationSnapshot"];
        readonly TransferReservationSnapshot: {
            readonly status: components["schemas"]["ReservationStatus"];
            /** @description Internal reason for the current status. Never included in the voucher. */
            readonly status_reason: string | null;
            readonly id: components["schemas"]["Uuid"];
            readonly code: string;
            /** @constant */
            readonly type: "transfer";
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @enum {string} */
            readonly source: "agency" | "representative" | "office";
            /** @enum {string} */
            readonly channel: "b2b" | "b2c";
            readonly agency_id: components["schemas"]["Uuid"] | null;
            readonly contact_id: components["schemas"]["Uuid"] | null;
            readonly agency_reference: string | null;
            readonly representative_user_id: number | null;
            readonly revision: number;
            readonly routes: readonly components["schemas"]["ReservationRouteSnapshot"][];
        };
        readonly ExcursionReservationSnapshot: {
            readonly status: components["schemas"]["ReservationStatus"];
            /** @description Internal reason for the current status. Never included in the voucher. */
            readonly status_reason: string | null;
            readonly id: components["schemas"]["Uuid"];
            readonly code: string;
            /** @constant */
            readonly type: "excursion";
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @enum {string} */
            readonly source: "agency" | "representative" | "office";
            /** @enum {string} */
            readonly channel: "b2b" | "b2c";
            readonly agency_id: components["schemas"]["Uuid"] | null;
            readonly contact_id: components["schemas"]["Uuid"] | null;
            readonly agency_reference: string | null;
            readonly representative_user_id: number | null;
            readonly revision: number;
            readonly excursion: components["schemas"]["ReservationExcursionSnapshot"];
        };
        readonly Reservation: components["schemas"]["TransferReservation"] | components["schemas"]["ExcursionReservation"];
        readonly TransferReservation: {
            readonly status: components["schemas"]["ReservationStatus"];
            /** @description Internal reason for the current status. Never included in the voucher. */
            readonly status_reason: string | null;
            readonly id: components["schemas"]["Uuid"];
            readonly code: string;
            /** @constant */
            readonly type: "transfer";
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @enum {string} */
            readonly source: "agency" | "representative" | "office";
            /** @enum {string} */
            readonly channel: "b2b" | "b2c";
            readonly agency_id: components["schemas"]["Uuid"] | null;
            readonly agency_name: string | null;
            readonly contact_id: components["schemas"]["Uuid"] | null;
            readonly agency_reference: string | null;
            readonly representative_user_id: number | null;
            readonly revision: number;
            readonly routes: readonly components["schemas"]["ReservationRoute"][];
        };
        readonly ExcursionReservation: {
            readonly status: components["schemas"]["ReservationStatus"];
            /** @description Internal reason for the current status. Never included in the voucher. */
            readonly status_reason: string | null;
            readonly id: components["schemas"]["Uuid"];
            readonly code: string;
            /** @constant */
            readonly type: "excursion";
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @enum {string} */
            readonly source: "agency" | "representative" | "office";
            /** @enum {string} */
            readonly channel: "b2b" | "b2c";
            readonly agency_id: components["schemas"]["Uuid"] | null;
            readonly agency_name: string | null;
            readonly contact_id: components["schemas"]["Uuid"] | null;
            readonly agency_reference: string | null;
            readonly representative_user_id: number | null;
            readonly revision: number;
            readonly excursion: components["schemas"]["ReservationExcursionSnapshot"];
        };
        readonly ReservationCreate: components["schemas"]["TransferReservationCreate"] | components["schemas"]["ExcursionReservationCreate"];
        readonly TransferReservationCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly holder_name: string;
            readonly email?: string | null;
            readonly phone?: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members?: readonly string[];
            readonly language?: string | null;
            readonly public_notes?: string | null;
            readonly internal_notes?: string | null;
            /** @constant */
            readonly source: "agency";
            readonly agency_id: components["schemas"]["Uuid"];
            readonly contact_id?: components["schemas"]["Uuid"] | null;
            readonly agency_reference?: string | null;
            readonly routes: readonly components["schemas"]["ReservationRouteInput"][];
            /** @constant */
            readonly type: "transfer";
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly holder_name: string;
            readonly email?: string | null;
            readonly phone?: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members?: readonly string[];
            readonly language?: string | null;
            readonly public_notes?: string | null;
            readonly internal_notes?: string | null;
            /** @constant */
            readonly source: "representative";
            readonly representative_user_id: number;
            readonly routes: readonly components["schemas"]["ReservationRouteInput"][];
            /** @constant */
            readonly type: "transfer";
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly holder_name: string;
            readonly email?: string | null;
            readonly phone?: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members?: readonly string[];
            readonly language?: string | null;
            readonly public_notes?: string | null;
            readonly internal_notes?: string | null;
            /** @constant */
            readonly source: "office";
            readonly routes: readonly components["schemas"]["ReservationRouteInput"][];
            /** @constant */
            readonly type: "transfer";
        };
        readonly ExcursionReservationCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly holder_name: string;
            readonly email?: string | null;
            readonly phone?: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members?: readonly string[];
            readonly language?: string | null;
            readonly public_notes?: string | null;
            readonly internal_notes?: string | null;
            /** @constant */
            readonly source: "agency";
            readonly agency_id: components["schemas"]["Uuid"];
            readonly contact_id?: components["schemas"]["Uuid"] | null;
            readonly agency_reference?: string | null;
            /** @constant */
            readonly type: "excursion";
            readonly excursion: components["schemas"]["ReservationExcursionInput"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly holder_name: string;
            readonly email?: string | null;
            readonly phone?: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members?: readonly string[];
            readonly language?: string | null;
            readonly public_notes?: string | null;
            readonly internal_notes?: string | null;
            /** @constant */
            readonly source: "representative";
            readonly representative_user_id: number;
            /** @constant */
            readonly type: "excursion";
            readonly excursion: components["schemas"]["ReservationExcursionInput"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly holder_name: string;
            readonly email?: string | null;
            readonly phone?: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members?: readonly string[];
            readonly language?: string | null;
            readonly public_notes?: string | null;
            readonly internal_notes?: string | null;
            /** @constant */
            readonly source: "office";
            /** @constant */
            readonly type: "excursion";
            readonly excursion: components["schemas"]["ReservationExcursionInput"];
        };
        readonly ReservationRevision: components["schemas"]["TransferReservationRevision"] | components["schemas"]["ExcursionReservationRevision"];
        readonly TransferReservationRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @constant */
            readonly source: "agency";
            readonly agency_id: components["schemas"]["Uuid"];
            readonly contact_id: components["schemas"]["Uuid"] | null;
            readonly agency_reference?: string | null;
            readonly routes: readonly components["schemas"]["ReservationRouteRevisionInput"][];
            /** @constant */
            readonly type: "transfer";
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @constant */
            readonly source: "representative";
            readonly representative_user_id: number;
            readonly routes: readonly components["schemas"]["ReservationRouteRevisionInput"][];
            /** @constant */
            readonly type: "transfer";
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @constant */
            readonly source: "office";
            readonly routes: readonly components["schemas"]["ReservationRouteRevisionInput"][];
            /** @constant */
            readonly type: "transfer";
        };
        readonly ExcursionReservationRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @constant */
            readonly source: "agency";
            readonly agency_id: components["schemas"]["Uuid"];
            readonly contact_id: components["schemas"]["Uuid"] | null;
            readonly agency_reference?: string | null;
            /** @constant */
            readonly type: "excursion";
            readonly excursion: components["schemas"]["ReservationExcursionRevisionInput"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @constant */
            readonly source: "representative";
            readonly representative_user_id: number;
            /** @constant */
            readonly type: "excursion";
            readonly excursion: components["schemas"]["ReservationExcursionRevisionInput"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly holder_name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly members: readonly string[];
            readonly language: string | null;
            readonly public_notes: string | null;
            readonly internal_notes: string | null;
            /** @constant */
            readonly source: "office";
            /** @constant */
            readonly type: "excursion";
            readonly excursion: components["schemas"]["ReservationExcursionRevisionInput"];
        };
        readonly ReservationResponse: {
            readonly data: components["schemas"]["Reservation"];
        };
        readonly ReservationPage: {
            readonly data: readonly components["schemas"]["Reservation"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ReservationChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["ReservationSnapshot"] | null;
            readonly after: components["schemas"]["ReservationSnapshot"];
            readonly restored_from_revision?: number | null;
            readonly reason?: string | null;
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly ReservationHistoryPage: {
            readonly data: readonly components["schemas"]["ReservationChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ReservationRepresentative: {
            readonly id: number;
            readonly name: string;
        };
        readonly ReservationRepresentativeList: {
            readonly data: readonly components["schemas"]["ReservationRepresentative"][];
        };
        readonly ReservationVoucherRoute: {
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly origin_name: string | null;
            readonly destination_name: string | null;
            readonly scheduled_at: components["schemas"]["ReservationBusinessInstant"];
            readonly flight: string | null;
            readonly kind: components["schemas"]["TransferRouteKind"];
            readonly origin_zone_name: string | null;
            readonly destination_zone_name: string | null;
            /** @description Flight departure of a departure route. scheduled_at is its pickup. */
            readonly flight_departure_at: components["schemas"]["ReservationBusinessInstant"] | null;
            /** @description Person in charge of this route, only when different from the holder. */
            readonly lead_name: string | null;
            /** @description Passengers of this route, only when different from the reservation. */
            readonly passengers: {
                readonly adults: number;
                readonly children: number;
                readonly infants: number;
            } | null;
        };
        readonly ReservationVoucher: components["schemas"]["TransferReservationVoucher"] | components["schemas"]["ExcursionReservationVoucher"];
        readonly TransferReservationVoucher: {
            readonly status: components["schemas"]["ReservationStatus"];
            readonly code: string;
            readonly revision: number;
            readonly holder_name: string;
            readonly members: readonly string[];
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly public_notes: string | null;
            readonly agency_name: string | null;
            readonly agency_reference: string | null;
            readonly routes: readonly components["schemas"]["ReservationVoucherRoute"][];
            /** @constant */
            readonly type: "transfer";
            readonly created_by_name: string | null;
            readonly created_at: components["schemas"]["ReservationBusinessInstant"];
            readonly holder_phone: string | null;
            readonly holder_email: string | null;
            readonly language: string | null;
            readonly company: components["schemas"]["ReservationVoucherCompany"];
            readonly instructions: readonly string[];
        };
        readonly ExcursionReservationVoucher: {
            readonly status: components["schemas"]["ReservationStatus"];
            readonly code: string;
            readonly revision: number;
            readonly holder_name: string;
            readonly members: readonly string[];
            readonly adults: number;
            readonly children: number;
            readonly infants: number;
            readonly public_notes: string | null;
            readonly agency_name: string | null;
            readonly agency_reference: string | null;
            /** @constant */
            readonly type: "excursion";
            readonly excursion: {
                readonly excursion_name: string;
                /** Format: date */
                readonly service_date: string;
                readonly shift_name: string;
                readonly shift_time: string;
                readonly pickup: {
                    readonly time: string | null;
                    readonly location: string | null;
                    readonly instructions: string | null;
                    readonly pending: boolean;
                    readonly zone_name: string | null;
                };
                readonly seller: {
                    readonly representative_name: string | null;
                    /** @description Always null: Apollo does not record a ticket number yet. */
                    readonly ticket_number: string | null;
                };
            };
            readonly created_by_name: string | null;
            readonly created_at: components["schemas"]["ReservationBusinessInstant"];
            readonly holder_phone: string | null;
            readonly holder_email: string | null;
            readonly language: string | null;
            readonly company: components["schemas"]["ReservationVoucherCompany"];
            readonly instructions: readonly string[];
        };
        readonly ReservationVoucherResponse: {
            readonly data: components["schemas"]["ReservationVoucher"];
        };
        /** @description Company details saved by the operator, or those of the server configuration. */
        readonly ReservationVoucherCompany: {
            readonly trade_name: string;
            readonly legal_name: string;
            readonly tax_id: string;
            readonly address: string;
            readonly phone: string;
            readonly email: string;
            readonly website: string;
        };
        /** @description address, email and website may be empty. A non-empty email must be valid. */
        readonly ReservationVoucherCompanyInput: {
            readonly trade_name: string;
            readonly legal_name: string;
            readonly tax_id: string;
            readonly address: string;
            readonly phone: string;
            readonly email: string;
            readonly website: string;
        };
        /** @description Plain text lines in printing order. {phone} is the only marker and prints the phone of the company. */
        readonly ReservationVoucherInstructionsInput: {
            readonly transfer: readonly string[];
            readonly excursion: readonly string[];
        };
        /** @description Texts by reservation type, with their {phone} marker. */
        readonly ReservationVoucherInstructions: {
            readonly transfer: readonly string[];
            readonly excursion: readonly string[];
        };
        /** @description keep leaves the logo that vouchers print now. */
        readonly ReservationVoucherLogoChoice: {
            /** @enum {string} */
            readonly action: "keep" | "remove";
        } | {
            /** @constant */
            readonly action: "replace";
            /** @description PNG or JPEG of at most 5,000,000 bytes and 4,000,000 pixels. */
            readonly content: string;
        };
        readonly ReservationVoucherSettingsInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly company: components["schemas"]["ReservationVoucherCompanyInput"];
            readonly instructions: components["schemas"]["ReservationVoucherInstructionsInput"];
            readonly logo: components["schemas"]["ReservationVoucherLogoChoice"];
        };
        readonly ReservationVoucherSettings: {
            readonly revision: number;
            readonly company: components["schemas"]["ReservationVoucherCompany"];
            readonly instructions: components["schemas"]["ReservationVoucherInstructions"];
            readonly logo: string | null;
            readonly saved_at: components["schemas"]["UtcInstant"] | null;
        };
        readonly ReservationVoucherSettingsResponse: {
            readonly data: components["schemas"]["ReservationVoucherSettings"];
        };
        readonly ReservationVoucherSettingsSnapshot: {
            readonly revision: number;
            readonly company: components["schemas"]["ReservationVoucherCompany"];
            readonly instructions: components["schemas"]["ReservationVoucherInstructions"];
            readonly logo_fingerprint: string | null;
        };
        readonly ReservationVoucherSettingsChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly before: components["schemas"]["ReservationVoucherSettingsSnapshot"] | null;
            readonly after: components["schemas"]["ReservationVoucherSettingsSnapshot"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
            readonly actor_name: string | null;
        };
        readonly ReservationVoucherSettingsHistoryPage: {
            readonly data: readonly components["schemas"]["ReservationVoucherSettingsChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ReservationVoucherSettingsValidationError: {
            readonly error: {
                /** @constant */
                readonly code: "validation_failed";
                readonly message: string;
                /** @enum {string} */
                readonly field?: "logo" | "instructions.transfer" | "instructions.excursion" | "company.trade_name" | "company.legal_name" | "company.tax_id" | "company.address" | "company.phone" | "company.email" | "company.website";
            };
        };
        readonly ReservationVoucherIssueInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
        };
        readonly ReservationVoucherIssue: {
            readonly id: components["schemas"]["Uuid"];
            readonly reservation_id: components["schemas"]["Uuid"];
            readonly revision: number;
            /** Format: date-time */
            readonly issued_at: string;
        };
        readonly ReservationVoucherIssueResponse: {
            readonly data: components["schemas"]["ReservationVoucherIssue"];
        };
        /**
         * @description Commercial validity, separate from operational and financial states. Cancelled is final.
         * @enum {string}
         */
        readonly ReservationStatus: "active" | "suspended" | "cancelled";
        readonly ReservationSuspendInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly reason?: string | null;
        };
        readonly ReservationCancelInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly reason: string;
        };
        readonly ReservationRestoreInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly source_revision: number;
            readonly reason?: string | null;
        };
        /** @description Conflict envelope for reservations. service_in_progress is returned when the reservation's operational service is already in progress or completed. reservation_cancelled rejects any change to a cancelled reservation. invalid_status_change rejects an action that does not apply to the current status. reschedule_required and service_date_past apply to reactivation. invalid_restore_source rejects an unavailable or non-prior source revision on restore. voucher_unavailable rejects issuing or downloading the voucher of a suspended or cancelled reservation. */
        readonly ReservationConflict: {
            readonly error: {
                /** @enum {string} */
                readonly code: "conflict" | "rate_changed" | "rate_available" | "rate_selection_required" | "service_in_progress" | "excursion_unavailable" | "reservation_cancelled" | "invalid_status_change" | "reschedule_required" | "service_date_past" | "invalid_restore_source" | "voucher_unavailable" | "supplier_rate_reason_required";
                readonly message: string;
            };
        };
        readonly ReservationValidationError: {
            readonly error: {
                /** @constant */
                readonly code: "validation_failed";
                readonly message: string;
                /** @enum {string} */
                readonly field?: "type" | "email" | "excursion" | "excursion.shift_id" | "excursion.lodging_id" | "excursion.supplier_id" | "excursion.rate.units";
            };
        };
        /**
         * @description sales_contact covers the agency contact and the internal representative credited with the sale.
         * @enum {string}
         */
        readonly ReservationSearchCriterion: "code" | "holder" | "origin" | "destination" | "origin_destination" | "agency" | "agency_reference" | "sales_contact";
        readonly ReservationCalendarDay: {
            /** Format: date */
            readonly date: string;
            readonly transfers: number;
            readonly excursions: number;
            /** @description Suspended services, not included in the other counts. */
            readonly suspended: number;
        };
        readonly ReservationCalendarSummary: {
            readonly data: readonly components["schemas"]["ReservationCalendarDay"][];
        };
        /** @description Operational state owned by Operations. none means that the service has no mission; withdrawn keeps the last state of a mission removed from dispatch. */
        readonly ReservationServiceOperationalState: {
            /** @constant */
            readonly mission: "none";
            readonly planning_status: null;
            readonly execution_status: null;
        } | {
            /** @enum {string} */
            readonly mission: "open" | "withdrawn";
            /** @enum {string} */
            readonly planning_status: "unassigned" | "assigned";
            /** @enum {string} */
            readonly execution_status: "pending" | "in_progress" | "completed" | "no_show";
        };
        readonly ReservationTransferRouteOperationalStatus: {
            readonly route_id: components["schemas"]["Uuid"];
            readonly operational: components["schemas"]["ReservationServiceOperationalState"];
        };
        readonly TransferReservationOperationalStatus: {
            readonly reservation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly type: "transfer";
            readonly routes: readonly components["schemas"]["ReservationTransferRouteOperationalStatus"][];
        };
        readonly ExcursionReservationOperationalStatus: {
            readonly reservation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly type: "excursion";
            readonly operational: components["schemas"]["ReservationServiceOperationalState"];
        };
        readonly ReservationOperationalStatus: components["schemas"]["TransferReservationOperationalStatus"] | components["schemas"]["ExcursionReservationOperationalStatus"];
        readonly ReservationOperationalStatusResponse: {
            readonly data: components["schemas"]["ReservationOperationalStatus"];
        };
        readonly ReservationCalendarTransfer: {
            readonly reservation_id: components["schemas"]["Uuid"];
            readonly code: string;
            /** @constant */
            readonly type: "transfer";
            readonly status: components["schemas"]["ReservationStatus"];
            readonly holder_name: string;
            /** @description Route time in America/Santo_Domingo. */
            readonly time: string;
            /** @enum {string} */
            readonly rate_status: "authorized" | "pending";
            readonly route_id: components["schemas"]["Uuid"];
            /** @description Lead of this route when it differs from the holder. */
            readonly lead_name: string | null;
            /** @enum {string} */
            readonly kind: "arrival" | "departure" | "interport" | "local";
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly origin_name: string | null;
            readonly destination_name: string | null;
            readonly operational: components["schemas"]["ReservationServiceOperationalState"];
        };
        readonly ReservationCalendarExcursion: {
            readonly reservation_id: components["schemas"]["Uuid"];
            readonly code: string;
            /** @constant */
            readonly type: "excursion";
            readonly status: components["schemas"]["ReservationStatus"];
            readonly holder_name: string;
            /** @description Shift time in America/Santo_Domingo. */
            readonly time: string;
            /** @enum {string} */
            readonly rate_status: "authorized" | "pending";
            readonly excursion_name: string;
            readonly shift_name: string;
            readonly pickup: {
                readonly time: string | null;
                readonly location: string | null;
                readonly pending: boolean;
            };
            readonly operational: components["schemas"]["ReservationServiceOperationalState"];
        };
        readonly ReservationCalendarService: components["schemas"]["ReservationCalendarTransfer"] | components["schemas"]["ReservationCalendarExcursion"];
        readonly ReservationCalendarPage: {
            readonly data: readonly components["schemas"]["ReservationCalendarService"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ExcursionRate: {
            readonly id: components["schemas"]["Uuid"];
            readonly excursion_id: components["schemas"]["Uuid"];
            /** @description Null applies to every shift. */
            readonly shift_id: components["schemas"]["Uuid"] | null;
            /** @description Null is a general rate. */
            readonly agency_id: components["schemas"]["Uuid"] | null;
            /**
             * @description person charges each passenger by age. group charges once for up to max_passengers. unit charges each unit of unit_capacity.
             * @enum {string}
             */
            readonly charge_unit: "person" | "group" | "unit";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            /**
             * @description Amount per adult, per group or per unit, depending on charge_unit.
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** @description Required for group rates and null otherwise. */
            readonly max_passengers: number | null;
            /** @description Required for unit rates and null otherwise, for example a vehicle or a buggy. */
            readonly unit_name: string | null;
            /** @description Passengers carried by each unit. Required for unit rates and null otherwise. */
            readonly unit_capacity: number | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            readonly revision: number;
        };
        readonly ExcursionRateCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly excursion_id: components["schemas"]["Uuid"];
            /** @description Null applies to every shift. */
            readonly shift_id: components["schemas"]["Uuid"] | null;
            /** @description Null is a general rate. */
            readonly agency_id: components["schemas"]["Uuid"] | null;
            /**
             * @description person charges each passenger by age. group charges once for up to max_passengers. unit charges each unit of unit_capacity.
             * @enum {string}
             */
            readonly charge_unit: "person" | "group" | "unit";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            /**
             * @description Amount per adult, per group or per unit, depending on charge_unit.
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** @description Required for group rates and null otherwise. */
            readonly max_passengers: number | null;
            /** @description Required for unit rates and null otherwise, for example a vehicle or a buggy. */
            readonly unit_name: string | null;
            /** @description Passengers carried by each unit. Required for unit rates and null otherwise. */
            readonly unit_capacity: number | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            /** @constant */
            readonly expected_revision: 0;
        };
        readonly ExcursionRateRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly excursion_id: components["schemas"]["Uuid"];
            /** @description Null applies to every shift. */
            readonly shift_id: components["schemas"]["Uuid"] | null;
            /** @description Null is a general rate. */
            readonly agency_id: components["schemas"]["Uuid"] | null;
            /**
             * @description person charges each passenger by age. group charges once for up to max_passengers. unit charges each unit of unit_capacity.
             * @enum {string}
             */
            readonly charge_unit: "person" | "group" | "unit";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            /**
             * @description Amount per adult, per group or per unit, depending on charge_unit.
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** @description Required for group rates and null otherwise. */
            readonly max_passengers: number | null;
            /** @description Required for unit rates and null otherwise, for example a vehicle or a buggy. */
            readonly unit_name: string | null;
            /** @description Passengers carried by each unit. Required for unit rates and null otherwise. */
            readonly unit_capacity: number | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            readonly expected_revision: number;
        };
        readonly ExcursionRateResponse: {
            readonly data: components["schemas"]["ExcursionRate"];
        };
        readonly ExcursionRatePage: {
            readonly data: readonly components["schemas"]["ExcursionRate"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ExcursionRateChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["ExcursionRate"] | null;
            readonly after: components["schemas"]["ExcursionRate"];
            readonly occurred_at: components["schemas"]["Instant"];
        };
        readonly ExcursionRateHistoryPage: {
            readonly data: readonly components["schemas"]["ExcursionRateChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly ExcursionRateQuoteLine: {
            /** @enum {string} */
            readonly concept: "adult" | "child" | "infant" | "group" | "unit";
            readonly quantity: number;
            /** @description Null when the rate does not declare the amount. */
            readonly unit_amount: string | null;
            readonly subtotal: string | null;
        };
        readonly ExcursionRateQuote: {
            readonly lines: readonly components["schemas"]["ExcursionRateQuoteLine"][];
            /** @description Sum of the line subtotals, or null while total_status is rule_pending. */
            readonly total: string | null;
            /** @enum {string} */
            readonly total_status: "calculated" | "rule_pending";
        };
        readonly ExcursionRateOption: {
            readonly id: components["schemas"]["Uuid"];
            readonly revision: number;
            /** @description Null applies to every shift. */
            readonly shift_id: components["schemas"]["Uuid"] | null;
            /**
             * @description person charges each passenger by age. group charges once for up to max_passengers. unit charges each unit of unit_capacity.
             * @enum {string}
             */
            readonly charge_unit: "person" | "group" | "unit";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            /**
             * @description Amount per adult, per group or per unit, depending on charge_unit.
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** @description Required for group rates and null otherwise. */
            readonly max_passengers: number | null;
            /** @description Required for unit rates and null otherwise, for example a vehicle or a buggy. */
            readonly unit_name: string | null;
            /** @description Passengers carried by each unit. Required for unit rates and null otherwise. */
            readonly unit_capacity: number | null;
            /** @description Breakdown for the requested passengers. Unit rates use the fewest units that carry everyone. */
            readonly quote: components["schemas"]["ExcursionRateQuote"];
        };
        readonly ExcursionRateOptions: {
            readonly data: readonly components["schemas"]["ExcursionRateOption"][];
        };
        readonly ExcursionRateConflict: {
            readonly error: {
                /** @constant */
                readonly code: "conflict";
                readonly message: string;
            };
        } | {
            readonly error: {
                /** @constant */
                readonly code: "rate_overlap";
                readonly message: string;
                readonly existing_id: components["schemas"]["Uuid"];
            };
        };
        readonly SupplierTransferRate: {
            readonly id: components["schemas"]["Uuid"];
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly origin_id: components["schemas"]["Uuid"];
            readonly zone_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly vehicle: string;
            readonly max_passengers: number;
            /**
             * @description service charges the whole vehicle or service. person charges each person.
             * @enum {string}
             */
            readonly charge_unit: "service" | "person";
            /** @enum {string} */
            readonly currency: "USD" | "DOP";
            /**
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            readonly applies_both_directions: boolean;
            readonly revision: number;
        };
        readonly SupplierTransferRateCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly origin_id: components["schemas"]["Uuid"];
            readonly zone_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly vehicle: string;
            readonly max_passengers: number;
            /**
             * @description service charges the whole vehicle or service. person charges each person.
             * @enum {string}
             */
            readonly charge_unit: "service" | "person";
            /** @enum {string} */
            readonly currency: "USD" | "DOP";
            /**
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            readonly applies_both_directions: boolean;
            /** @constant */
            readonly expected_revision: 0;
        };
        readonly SupplierTransferRateRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly origin_id: components["schemas"]["Uuid"];
            readonly zone_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly vehicle: string;
            readonly max_passengers: number;
            /**
             * @description service charges the whole vehicle or service. person charges each person.
             * @enum {string}
             */
            readonly charge_unit: "service" | "person";
            /** @enum {string} */
            readonly currency: "USD" | "DOP";
            /**
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            readonly applies_both_directions: boolean;
            readonly expected_revision: number;
        };
        readonly SupplierTransferRateResponse: {
            readonly data: components["schemas"]["SupplierTransferRate"];
        };
        readonly SupplierTransferRatePage: {
            readonly data: readonly components["schemas"]["SupplierTransferRate"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly SupplierTransferRateChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["SupplierTransferRate"] | null;
            readonly after: components["schemas"]["SupplierTransferRate"];
            readonly occurred_at: components["schemas"]["Instant"];
        };
        readonly SupplierTransferRateHistoryPage: {
            readonly data: readonly components["schemas"]["SupplierTransferRateChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly SupplierTransferRateConflict: {
            readonly error: {
                /** @constant */
                readonly code: "conflict";
                readonly message: string;
            };
        } | {
            readonly error: {
                /** @constant */
                readonly code: "rate_overlap";
                readonly message: string;
                readonly existing_id: components["schemas"]["Uuid"];
            };
        };
        readonly SupplierExcursionRate: {
            readonly id: components["schemas"]["Uuid"];
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly excursion_id: components["schemas"]["Uuid"];
            /** @description Null applies to every shift. */
            readonly shift_id: components["schemas"]["Uuid"] | null;
            /**
             * @description person charges each passenger by age. group charges once for up to max_passengers. unit charges each unit of unit_capacity.
             * @enum {string}
             */
            readonly charge_unit: "person" | "group" | "unit";
            /** @enum {string} */
            readonly currency: "USD" | "DOP";
            /**
             * @description Amount per adult, per group or per unit, depending on charge_unit.
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** @description Required for group rates and null otherwise. */
            readonly max_passengers: number | null;
            /** @description Required for unit rates and null otherwise, for example a vehicle or a buggy. */
            readonly unit_name: string | null;
            /** @description Passengers carried by each unit. Required for unit rates and null otherwise. */
            readonly unit_capacity: number | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            readonly revision: number;
        };
        readonly SupplierExcursionRateCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly excursion_id: components["schemas"]["Uuid"];
            /** @description Null applies to every shift. */
            readonly shift_id: components["schemas"]["Uuid"] | null;
            /**
             * @description person charges each passenger by age. group charges once for up to max_passengers. unit charges each unit of unit_capacity.
             * @enum {string}
             */
            readonly charge_unit: "person" | "group" | "unit";
            /** @enum {string} */
            readonly currency: "USD" | "DOP";
            /**
             * @description Amount per adult, per group or per unit, depending on charge_unit.
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** @description Required for group rates and null otherwise. */
            readonly max_passengers: number | null;
            /** @description Required for unit rates and null otherwise, for example a vehicle or a buggy. */
            readonly unit_name: string | null;
            /** @description Passengers carried by each unit. Required for unit rates and null otherwise. */
            readonly unit_capacity: number | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            /** @constant */
            readonly expected_revision: 0;
        };
        readonly SupplierExcursionRateRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly supplier_id: components["schemas"]["Uuid"];
            readonly excursion_id: components["schemas"]["Uuid"];
            /** @description Null applies to every shift. */
            readonly shift_id: components["schemas"]["Uuid"] | null;
            /**
             * @description person charges each passenger by age. group charges once for up to max_passengers. unit charges each unit of unit_capacity.
             * @enum {string}
             */
            readonly charge_unit: "person" | "group" | "unit";
            /** @enum {string} */
            readonly currency: "USD" | "DOP";
            /**
             * @description Amount per adult, per group or per unit, depending on charge_unit.
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** @description Required for group rates and null otherwise. */
            readonly max_passengers: number | null;
            /** @description Required for unit rates and null otherwise, for example a vehicle or a buggy. */
            readonly unit_name: string | null;
            /** @description Passengers carried by each unit. Required for unit rates and null otherwise. */
            readonly unit_capacity: number | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly active: boolean;
            readonly expected_revision: number;
        };
        readonly SupplierExcursionRateResponse: {
            readonly data: components["schemas"]["SupplierExcursionRate"];
        };
        readonly SupplierExcursionRatePage: {
            readonly data: readonly components["schemas"]["SupplierExcursionRate"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly SupplierExcursionRateChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["SupplierExcursionRate"] | null;
            readonly after: components["schemas"]["SupplierExcursionRate"];
            readonly occurred_at: components["schemas"]["Instant"];
        };
        readonly SupplierExcursionRateHistoryPage: {
            readonly data: readonly components["schemas"]["SupplierExcursionRateChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly SupplierExcursionRateConflict: {
            readonly error: {
                /** @constant */
                readonly code: "conflict";
                readonly message: string;
            };
        } | {
            readonly error: {
                /** @constant */
                readonly code: "rate_overlap";
                readonly message: string;
                readonly existing_id: components["schemas"]["Uuid"];
            };
        };
        readonly TransferRate: {
            readonly id: components["schemas"]["Uuid"];
            readonly origin_id: components["schemas"]["Uuid"];
            readonly zone_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly vehicle: string;
            readonly max_passengers: number;
            /**
             * @description service charges the whole vehicle or service. person charges each person.
             * @enum {string}
             */
            readonly charge_unit: "service" | "person";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            /**
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on: string | null;
            readonly agency_id: components["schemas"]["Uuid"] | null;
            readonly active: boolean;
            readonly applies_both_directions: boolean;
            readonly revision: number;
        };
        readonly TransferRateCreate: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly origin_id: components["schemas"]["Uuid"];
            readonly zone_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly vehicle: string;
            readonly max_passengers: number;
            /**
             * @description service charges the whole vehicle or service. person charges each person.
             * @enum {string}
             */
            readonly charge_unit: "service" | "person";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            /**
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount?: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount?: string | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on?: string | null;
            readonly agency_id?: components["schemas"]["Uuid"] | null;
            readonly active: boolean;
            readonly applies_both_directions: boolean;
            /** @constant */
            readonly expected_revision: 0;
        };
        readonly TransferRateRevision: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly origin_id: components["schemas"]["Uuid"];
            readonly zone_id: components["schemas"]["Uuid"];
            /** @enum {string} */
            readonly mode: "private" | "shared";
            readonly vehicle: string;
            readonly max_passengers: number;
            /**
             * @description service charges the whole vehicle or service. person charges each person.
             * @enum {string}
             */
            readonly charge_unit: "service" | "person";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            /**
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount?: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount?: string | null;
            /** Format: date */
            readonly starts_on: string;
            /** @description Exclusive end date. Must follow starts_on. Null means open-ended. */
            readonly ends_on?: string | null;
            readonly agency_id?: components["schemas"]["Uuid"] | null;
            readonly active: boolean;
            readonly applies_both_directions: boolean;
            readonly expected_revision: number;
        };
        readonly TransferRateResponse: {
            readonly data: components["schemas"]["TransferRate"];
        };
        readonly TransferRatePage: {
            readonly data: readonly components["schemas"]["TransferRate"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly TransferRateChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly entity_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_name: string | null;
            readonly before: components["schemas"]["TransferRate"] | null;
            readonly after: components["schemas"]["TransferRate"];
            readonly occurred_at: components["schemas"]["Instant"];
        };
        readonly TransferRateHistoryPage: {
            readonly data: readonly components["schemas"]["TransferRateChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly TransferRateOption: {
            readonly id: components["schemas"]["Uuid"];
            readonly revision: number;
            /**
             * @example 0.10
             * @example 9999999999.99
             */
            readonly amount: string;
            /** @description Amount per child in person rates. 0.00 is free; null is undeclared, so a total with children stays rule_pending. */
            readonly child_amount: string | null;
            /** @description Amount per infant in person rates. 0.00 is free; null is undeclared, so a total with infants stays rule_pending. */
            readonly infant_amount: string | null;
            /**
             * @description service charges the whole vehicle or service. person charges each person.
             * @enum {string}
             */
            readonly charge_unit: "service" | "person";
            /** @enum {string} */
            readonly currency: "USD" | "DOP" | "EUR";
            readonly vehicle: string;
            readonly max_passengers: number;
        };
        readonly TransferRateOptions: {
            readonly data: readonly components["schemas"]["TransferRateOption"][];
        };
        readonly TransferRateConflict: {
            readonly error: {
                /** @constant */
                readonly code: "conflict";
                readonly message: string;
            };
        } | {
            readonly error: {
                /** @constant */
                readonly code: "rate_overlap";
                readonly message: string;
                readonly existing_id: components["schemas"]["Uuid"];
            };
        };
        /** @enum {string} */
        readonly PartyReferencePolicy: "required" | "optional" | "unused";
        /** @enum {string} */
        readonly PartyService: "transport" | "excursion";
        readonly PartyCompanyInput: {
            readonly name: string;
            readonly email?: string | null;
            readonly phone?: string | null;
            readonly tax_id?: string | null;
        };
        readonly PartyCompanyRevision: {
            readonly name: string;
            readonly email: string | null;
            readonly phone: string | null;
            readonly tax_id: string | null;
        };
        readonly PartyContactInput: {
            readonly name: string;
            readonly email?: string | null;
            readonly phone?: string | null;
        };
        readonly PartyContactRevision: {
            readonly name: string;
            readonly email: string | null;
            readonly phone: string | null;
        };
        readonly PartyConflict: {
            readonly error: {
                /** @constant */
                readonly code: "conflict";
                readonly message: string;
            } | {
                /** @constant */
                readonly code: "party_duplicate";
                readonly message: string;
                readonly existing_partner_id: number;
            };
        };
        readonly PartyAgencyProfile: {
            readonly id: components["schemas"]["Uuid"];
            readonly partner_id: number;
            readonly active: boolean;
            readonly revision: number;
            readonly reference_policy: components["schemas"]["PartyReferencePolicy"];
        };
        readonly PartyAgencyRead: {
            readonly id: components["schemas"]["Uuid"];
            readonly partner_id: number;
            readonly active: boolean;
            readonly revision: number;
            readonly reference_policy: components["schemas"]["PartyReferencePolicy"];
            readonly name: string | null;
            readonly email: string | null;
            readonly phone: string | null;
            readonly tax_id: string | null;
            readonly partner_version: string | null;
            /** @enum {string} */
            readonly partner_status: "available" | "archived" | "unavailable";
            readonly available: boolean;
        };
        readonly PartyAgencyProfileResponse: {
            readonly data: components["schemas"]["PartyAgencyProfile"];
        };
        readonly PartyAgencyResponse: {
            readonly data: components["schemas"]["PartyAgencyRead"];
        };
        readonly PartyAgencyPage: {
            readonly data: readonly components["schemas"]["PartyAgencyRead"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly PartyAgencyChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly entity_id: components["schemas"]["Uuid"];
            readonly before: components["schemas"]["PartyAgencyProfile"] | null;
            readonly after: components["schemas"]["PartyAgencyProfile"];
            readonly canonical_fields: readonly ("name" | "tax_id" | "email" | "phone")[];
            readonly occurred_at: components["schemas"]["Instant"];
            readonly actor_name: string | null;
        };
        readonly PartyAgencyHistory: {
            readonly data: readonly components["schemas"]["PartyAgencyChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly PartyAgencyCreateInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly active: boolean;
            readonly reference_policy: components["schemas"]["PartyReferencePolicy"];
            readonly partner: components["schemas"]["PartyCompanyInput"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly active: boolean;
            readonly reference_policy: components["schemas"]["PartyReferencePolicy"];
            readonly partner_id: number;
        };
        readonly PartyAgencyReviseInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly active: boolean;
            readonly reference_policy: components["schemas"]["PartyReferencePolicy"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly active: boolean;
            readonly reference_policy: components["schemas"]["PartyReferencePolicy"];
            readonly partner: components["schemas"]["PartyCompanyRevision"];
            readonly expected_partner_version: string;
        };
        readonly PartyContactProfile: {
            readonly id: components["schemas"]["Uuid"];
            readonly partner_id: number;
            readonly active: boolean;
            readonly revision: number;
            readonly agency_id: components["schemas"]["Uuid"];
        };
        readonly PartyContactRead: {
            readonly id: components["schemas"]["Uuid"];
            readonly partner_id: number;
            readonly active: boolean;
            readonly revision: number;
            readonly agency_id: components["schemas"]["Uuid"];
            readonly name: string | null;
            readonly email: string | null;
            readonly phone: string | null;
            readonly partner_version: string | null;
            /** @enum {string} */
            readonly partner_status: "available" | "archived" | "unavailable";
            readonly available: boolean;
        };
        readonly PartyContactProfileResponse: {
            readonly data: components["schemas"]["PartyContactProfile"];
        };
        readonly PartyContactResponse: {
            readonly data: components["schemas"]["PartyContactRead"];
        };
        readonly PartyContactPage: {
            readonly data: readonly components["schemas"]["PartyContactRead"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly PartyContactChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly entity_id: components["schemas"]["Uuid"];
            readonly before: components["schemas"]["PartyContactProfile"] | null;
            readonly after: components["schemas"]["PartyContactProfile"];
            readonly canonical_fields: readonly ("name" | "tax_id" | "email" | "phone")[];
            readonly occurred_at: components["schemas"]["Instant"];
            readonly actor_name: string | null;
        };
        readonly PartyContactHistory: {
            readonly data: readonly components["schemas"]["PartyContactChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly PartyContactCreateInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly active: boolean;
            readonly partner: components["schemas"]["PartyContactInput"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly active: boolean;
            readonly partner_id: number;
        };
        readonly PartyContactReviseInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly active: boolean;
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly active: boolean;
            readonly partner: components["schemas"]["PartyContactRevision"];
            readonly expected_partner_version: string;
        };
        readonly PartySupplierProfile: {
            readonly id: components["schemas"]["Uuid"];
            readonly partner_id: number;
            readonly active: boolean;
            readonly revision: number;
            readonly services: readonly components["schemas"]["PartyService"][];
        };
        readonly PartySupplierRead: {
            readonly id: components["schemas"]["Uuid"];
            readonly partner_id: number;
            readonly active: boolean;
            readonly revision: number;
            readonly services: readonly components["schemas"]["PartyService"][];
            readonly name: string | null;
            readonly email: string | null;
            readonly phone: string | null;
            readonly tax_id: string | null;
            readonly partner_version: string | null;
            /** @enum {string} */
            readonly partner_status: "available" | "archived" | "unavailable";
            readonly available: boolean;
        };
        readonly PartySupplierProfileResponse: {
            readonly data: components["schemas"]["PartySupplierProfile"];
        };
        readonly PartySupplierResponse: {
            readonly data: components["schemas"]["PartySupplierRead"];
        };
        readonly PartySupplierPage: {
            readonly data: readonly components["schemas"]["PartySupplierRead"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly PartySupplierChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly entity_id: components["schemas"]["Uuid"];
            readonly before: components["schemas"]["PartySupplierProfile"] | null;
            readonly after: components["schemas"]["PartySupplierProfile"];
            readonly canonical_fields: readonly ("name" | "tax_id" | "email" | "phone")[];
            readonly occurred_at: components["schemas"]["Instant"];
            readonly actor_name: string | null;
        };
        readonly PartySupplierHistory: {
            readonly data: readonly components["schemas"]["PartySupplierChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly PartySupplierCreateInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly active: boolean;
            readonly services: readonly components["schemas"]["PartyService"][];
            readonly partner: components["schemas"]["PartyCompanyInput"];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly active: boolean;
            readonly services: readonly components["schemas"]["PartyService"][];
            readonly partner_id: number;
        };
        readonly PartySupplierReviseInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly active: boolean;
            readonly services: readonly components["schemas"]["PartyService"][];
        } | {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly active: boolean;
            readonly services: readonly components["schemas"]["PartyService"][];
            readonly partner: components["schemas"]["PartyCompanyRevision"];
            readonly expected_partner_version: string;
        };
        /** @enum {string} */
        readonly CatalogPlaceType: "airport" | "seaport" | "lodging" | "point_of_interest";
        readonly CatalogAssignment: {
            readonly zone_id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly starts_on: string;
            readonly ends_on: string | null;
        };
        readonly CatalogAssignmentInput: {
            readonly zone_id: components["schemas"]["Uuid"];
            /** Format: date */
            readonly starts_on: string;
            readonly ends_on?: string | null;
        };
        readonly CatalogConflict: {
            readonly error: {
                /** @constant */
                readonly code: "conflict";
                readonly message: string;
            } | {
                /** @constant */
                readonly code: "catalog_duplicate";
                readonly message: string;
                readonly existing_id: components["schemas"]["Uuid"];
            };
        };
        readonly CatalogZone: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly active: boolean;
            readonly code: string;
            readonly revision: number;
        };
        readonly CatalogZoneResponse: {
            readonly data: components["schemas"]["CatalogZone"];
        };
        readonly CatalogZonePage: {
            readonly data: readonly components["schemas"]["CatalogZone"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly CatalogZoneChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            /** @constant */
            readonly entity: "zones";
            readonly entity_id: components["schemas"]["Uuid"];
            readonly before: components["schemas"]["CatalogZone"] | null;
            readonly after: components["schemas"]["CatalogZone"];
            readonly occurred_at: components["schemas"]["Instant"];
            /** @description Current display name of the actor, or null if the identity is unavailable. */
            readonly actor_name: string | null;
        };
        readonly CatalogZoneHistory: {
            readonly data: readonly components["schemas"]["CatalogZoneChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly CatalogZoneCreateInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly name: string;
            readonly active: boolean;
            readonly code: string;
        };
        readonly CatalogZoneReviseInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly name: string;
            readonly active: boolean;
            readonly code: string;
        };
        readonly CatalogPlace: {
            readonly id: components["schemas"]["Uuid"];
            readonly name: string;
            readonly active: boolean;
            readonly type: components["schemas"]["CatalogPlaceType"];
            readonly iata_code: string | null;
            readonly aliases: readonly string[];
            readonly access_instructions: string | null;
            readonly revision: number;
            readonly zone_assignments: readonly components["schemas"]["CatalogAssignment"][];
        };
        readonly CatalogPlaceResponse: {
            readonly data: components["schemas"]["CatalogPlace"];
        };
        readonly CatalogPlacePage: {
            readonly data: readonly components["schemas"]["CatalogPlace"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly CatalogPlaceChange: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            /** @constant */
            readonly entity: "places";
            readonly entity_id: components["schemas"]["Uuid"];
            readonly before: components["schemas"]["CatalogPlace"] | null;
            readonly after: components["schemas"]["CatalogPlace"];
            readonly occurred_at: components["schemas"]["Instant"];
            /** @description Current display name of the actor, or null if the identity is unavailable. */
            readonly actor_name: string | null;
        };
        readonly CatalogPlaceHistory: {
            readonly data: readonly components["schemas"]["CatalogPlaceChange"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly CatalogPlaceCreateInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @constant */
            readonly expected_revision: 0;
            readonly name: string;
            readonly active: boolean;
            readonly type: components["schemas"]["CatalogPlaceType"];
            readonly iata_code?: string | null;
            readonly aliases?: readonly string[];
            readonly access_instructions?: string | null;
            readonly zone_assignment?: components["schemas"]["CatalogAssignmentInput"];
        };
        readonly CatalogPlaceReviseInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly expected_revision: number;
            readonly name: string;
            readonly active: boolean;
            readonly type: components["schemas"]["CatalogPlaceType"];
            readonly iata_code?: string | null;
            readonly aliases?: readonly string[];
            readonly access_instructions?: string | null;
            readonly zone_assignment?: components["schemas"]["CatalogAssignmentInput"];
        };
        /** @constant */
        readonly SupportProfile: "technical-support";
        readonly SupportMembershipContext: {
            readonly id: components["schemas"]["Uuid"];
            readonly profile: components["schemas"]["SupportProfile"];
            readonly label: string;
            /** @constant */
            readonly package_version: 1;
            readonly revision: number;
            readonly additional_package: components["schemas"]["AdditionalPackage"];
            readonly capabilities: readonly string[];
            readonly scope: components["schemas"]["Scope"];
            readonly ends_at: components["schemas"]["Instant"];
            readonly support_ticket: string;
        };
        readonly SupportMembershipSnapshot: {
            readonly id: components["schemas"]["Uuid"];
            readonly user_id: number;
            readonly operator_id: components["schemas"]["ScopeId"];
            readonly profile: components["schemas"]["SupportProfile"];
            /** @constant */
            readonly package_version: 1;
            readonly additional_package: null;
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly active: boolean;
            readonly starts_at: components["schemas"]["Instant"];
            readonly ends_at: components["schemas"]["Instant"];
            readonly revision: number;
            readonly support_ticket: string;
        };
        readonly SupportMembershipResponse: {
            readonly data: components["schemas"]["SupportMembershipSnapshot"];
        };
        /** @description Temporary technical support only. Ticket and explicit end are mandatory; no additional business package. POST requires revision 0, PATCH the current revision. Personal administrator approval is recorded in reason; the grant cannot exceed actor scope or expiry. */
        readonly SupportMembershipChangeInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly user_id: number;
            readonly profile: components["schemas"]["SupportProfile"];
            /** @constant */
            readonly package_version: 1;
            readonly additional_package?: null;
            readonly branch_id?: components["schemas"]["ScopeId"] | null;
            readonly active: boolean;
            readonly starts_at: components["schemas"]["Instant"];
            readonly ends_at: components["schemas"]["Instant"];
            readonly expected_revision: number;
            readonly reason: string;
            readonly support_ticket: string;
        };
        /** @description Canonical new support identity only. A ticket and future explicit end are mandatory; no additional package. Initial credentials use the existing one-use link and support requires MFA before access. */
        readonly SupportUserInvitationInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @description Trimmed nonblank; domain maximum 255 UTF-8 bytes. */
            readonly name: string;
            readonly email: components["schemas"]["Email"];
            readonly profile: components["schemas"]["SupportProfile"];
            readonly reason: string;
            readonly branch_id?: components["schemas"]["ScopeId"] | null;
            readonly ends_at: components["schemas"]["Instant"];
            readonly additional_package?: null;
            readonly support_ticket: string;
        };
        /** @description Snapshot fields plus canonical user projection; no credentials or upstream roles. Schema composition leaves additional properties to the outer boundary. */
        readonly SupportMembershipDirectoryRow: {
            readonly id: components["schemas"]["Uuid"];
            readonly user_id: number;
            readonly operator_id: components["schemas"]["ScopeId"];
            readonly profile: components["schemas"]["SupportProfile"];
            /** @constant */
            readonly package_version: 1;
            readonly additional_package: null;
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly active: boolean;
            readonly starts_at: components["schemas"]["Instant"];
            readonly ends_at: components["schemas"]["Instant"];
            readonly revision: number;
            readonly user: {
                readonly name: string;
                readonly email: components["schemas"]["Email"];
                readonly active: boolean;
            };
            readonly support_ticket: string;
        };
        readonly SupportMembershipHistoryEvent: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_membership_id: components["schemas"]["Uuid"];
            readonly reason: string;
            readonly before: components["schemas"]["SupportMembershipSnapshot"] | null;
            readonly after: components["schemas"]["SupportMembershipSnapshot"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly SupportMembershipPage: {
            readonly data: readonly components["schemas"]["SupportMembershipDirectoryRow"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly SupportMembershipHistoryPage: {
            readonly data: readonly components["schemas"]["SupportMembershipHistoryEvent"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly MfaRecoveryStateResponse: {
            readonly data: {
                readonly user_id: number;
                readonly revision: number;
                readonly pending: boolean;
            };
        };
        readonly MfaRecoveryAuthorizationInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly user_id: number;
            readonly expected_revision: number;
            /** @description Nonblank, no NUL; multiline text permitted. Domain limit also 2000 UTF-8 bytes. Record verification, never secrets or identity-document contents. */
            readonly reason: string;
            /** @description Reference only, also at most 200 UTF-8 bytes. No document uploads or credentials. */
            readonly evidence_reference: string;
        };
        readonly MfaRecoveryAuthorizationResponse: {
            readonly data: {
                readonly user_id: number;
                readonly revision: number;
                /** Format: date-time */
                readonly expires_at: string;
                readonly authorization_token: string | null;
                readonly replayed: boolean;
            };
        };
        readonly Uuid: string;
        readonly ScopeId: string;
        /** Format: email */
        readonly Email: string;
        readonly LoginPassword: string;
        /** @enum {string} */
        readonly Profile: "administrator" | "reservations" | "operations" | "sales" | "finance";
        /**
         * @description Only reservations profile v1; adds collection, not refunds. Privileged package requires MFA.
         * @enum {string|null}
         */
        readonly AdditionalPackage: "reservation-payments:v1" | null;
        /**
         * Format: date-time
         * @description Offset required; request controller accepts whole seconds with explicit numeric offset, not local dates or Z shorthand.
         */
        readonly Instant: string;
        /**
         * Format: date-time
         * @description History occurrence instant projected in UTC at whole-second journal precision, independent of the PostgreSQL session timezone.
         */
        readonly UtcInstant: string;
        readonly SessionResponse: {
            readonly data: {
                readonly authenticated: boolean;
                readonly csrf_token: string;
            };
        };
        readonly Credentials: {
            readonly email: components["schemas"]["Email"];
            readonly password: components["schemas"]["LoginPassword"];
        };
        readonly MfaRecoveryEnrolmentInput: {
            readonly email: components["schemas"]["Email"];
            readonly password: components["schemas"]["LoginPassword"];
            readonly authorization_token: string;
        };
        /** @description Only one nonempty MFA method may be supplied; null/empty follows Laravel normalization. */
        readonly LoginInput: {
            readonly email: components["schemas"]["Email"];
            readonly password: components["schemas"]["LoginPassword"];
            readonly code?: string | null;
            readonly recovery_code?: string | null;
        };
        readonly EnrolmentResponse: {
            readonly data: {
                /** @constant */
                readonly authenticated: false;
                readonly csrf_token: string;
                readonly secret: string;
                /** @constant */
                readonly expires_in: 300;
            };
        };
        readonly EnrolmentConfirmation: {
            readonly data: {
                /** @constant */
                readonly authenticated: true;
                readonly csrf_token: string;
                readonly recovery_codes: readonly string[];
            };
        };
        readonly PasswordResetInput: {
            readonly email: components["schemas"]["Email"];
            readonly token: string;
            /** @description Also at most 72 UTF-8 bytes; maxLength is not sufficient for multibyte text. Server validates bytes and exact confirmation. */
            readonly password: string;
            readonly password_confirmation: string;
        };
        readonly ApiError: {
            readonly error: {
                /** @enum {string} */
                readonly code: "bad_request" | "unauthenticated" | "access_denied" | "not_found" | "method_not_allowed" | "conflict" | "csrf_mismatch" | "validation_failed" | "too_many_attempts" | "server_error" | "service_unavailable" | "already_authenticated" | "origin_denied" | "invalid_credentials" | "mfa_required" | "mfa_enrollment_required" | "enrollment_invalid" | "invalid_code" | "membership_conflict" | "invalid_membership" | "identity_conflict" | "invalid_invitation" | "reset_invalid";
                readonly message: string;
            };
        };
        readonly Scope: {
            readonly operator_id: components["schemas"]["ScopeId"];
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly assigned_user_id: number | null;
        };
        readonly MembershipContext: {
            readonly id: components["schemas"]["Uuid"];
            readonly profile: components["schemas"]["Profile"];
            readonly label: string;
            /** @constant */
            readonly package_version: 1;
            readonly revision: number;
            readonly additional_package: components["schemas"]["AdditionalPackage"];
            readonly capabilities: readonly string[];
            readonly scope: components["schemas"]["Scope"];
        };
        readonly MembershipSnapshot: {
            readonly id: components["schemas"]["Uuid"];
            readonly user_id: number;
            readonly operator_id: components["schemas"]["ScopeId"];
            readonly profile: components["schemas"]["Profile"];
            /** @constant */
            readonly package_version: 1;
            readonly additional_package: components["schemas"]["AdditionalPackage"];
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly active: boolean;
            readonly starts_at: components["schemas"]["Instant"];
            readonly ends_at: components["schemas"]["Instant"] | null;
            readonly revision: number;
        };
        readonly MembershipResponse: {
            readonly data: components["schemas"]["MembershipSnapshot"];
        };
        /** @description POST requires expected_revision=0; PATCH requires >=1. Null ends_at permitted, otherwise strictly after starts_at. Additional package only for reservations, never own or foreign membership. Nonblank trimmed reason required. */
        readonly MembershipChangeInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly user_id: number;
            readonly profile: components["schemas"]["Profile"];
            /** @constant */
            readonly package_version: 1;
            readonly additional_package?: components["schemas"]["AdditionalPackage"];
            readonly branch_id?: components["schemas"]["ScopeId"] | null;
            readonly active: boolean;
            readonly starts_at: components["schemas"]["Instant"];
            readonly ends_at?: components["schemas"]["Instant"] | null;
            readonly expected_revision: number;
            readonly reason: string;
        };
        readonly UserInvitationInput: {
            readonly operation_id: components["schemas"]["Uuid"];
            /** @description Trimmed nonblank; domain maximum 255 UTF-8 bytes. */
            readonly name: string;
            readonly email: components["schemas"]["Email"];
            readonly profile: components["schemas"]["Profile"];
            readonly reason: string;
            readonly branch_id?: components["schemas"]["ScopeId"] | null;
            readonly ends_at?: components["schemas"]["Instant"] | null;
            readonly additional_package?: components["schemas"]["AdditionalPackage"];
        };
        /** @description Snapshot fields plus canonical user projection; no credentials or upstream roles. Schema composition leaves additional properties to the outer boundary. */
        readonly MembershipDirectoryRow: {
            readonly id: components["schemas"]["Uuid"];
            readonly user_id: number;
            readonly operator_id: components["schemas"]["ScopeId"];
            readonly profile: components["schemas"]["Profile"];
            /** @constant */
            readonly package_version: 1;
            readonly additional_package: components["schemas"]["AdditionalPackage"];
            readonly branch_id: components["schemas"]["ScopeId"] | null;
            readonly active: boolean;
            readonly starts_at: components["schemas"]["Instant"];
            readonly ends_at: components["schemas"]["Instant"] | null;
            readonly revision: number;
            readonly user: {
                readonly name: string;
                readonly email: components["schemas"]["Email"];
                readonly active: boolean;
            };
        };
        readonly MembershipHistoryEvent: {
            readonly operation_id: components["schemas"]["Uuid"];
            readonly actor_user_id: number;
            readonly actor_membership_id: components["schemas"]["Uuid"];
            readonly reason: string;
            readonly before: components["schemas"]["MembershipSnapshot"] | null;
            readonly after: components["schemas"]["MembershipSnapshot"];
            readonly occurred_at: components["schemas"]["UtcInstant"];
        };
        readonly SecurityEvent: {
            readonly id: components["schemas"]["Uuid"];
            readonly user_id: number;
            readonly event: string;
            readonly occurred_at: components["schemas"]["Instant"];
        };
        readonly MembershipPage: {
            readonly data: readonly components["schemas"]["MembershipDirectoryRow"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly MembershipHistoryPage: {
            readonly data: readonly components["schemas"]["MembershipHistoryEvent"][];
            readonly page: number;
            readonly has_more: boolean;
        };
        readonly SecurityEventPage: {
            readonly data: readonly components["schemas"]["SecurityEvent"][];
            readonly page: number;
            readonly has_more: boolean;
        };
    };
    responses: {
        /** @description Bootstrapped failures share error.code and safe Spanish error.message, without reflected input, raw framework errors, debug data or field values. 401 session; 403 origin/scope; 404 unknown resource; 405 unsupported method (Allow retained); 409 conflicts/enrolment; 419 CSRF; 422 input/credentials; 429 shared limits (Retry-After retained); 500/503 sanitized server/unavailable. HEAD remains bodyless. The disposable entrypoint's pre-bootstrap 413 is an empty transport response, not an application JSON failure. Bootstrap/process failures outside the kernel are not certified by this envelope. */
        readonly Failure: {
            headers: {
                /** @description Seconds until another attempt when rate limited */
                readonly "Retry-After"?: string;
                readonly [name: string]: unknown;
            };
            content: {
                readonly "application/json": components["schemas"]["ApiError"];
            };
        };
    };
    parameters: {
        /** @description Opaque tourism profile ID. */
        readonly PartyId: components["schemas"]["Uuid"];
        /** @description Agency profile that owns the contact. */
        readonly PartyAgencyId: components["schemas"]["Uuid"];
        /** @description Effective availability, including the canonical partner and the parent agency. */
        readonly PartyActive: "true" | "false";
        /** @description Literal normalized substring of the canonical name. */
        readonly PartyText: string;
        /** @description Filter by agency reference policy. */
        readonly PartyReferencePolicy: components["schemas"]["PartyReferencePolicy"];
        /** @description Filter by supplier service. */
        readonly PartyService: components["schemas"]["PartyService"];
        /** @description Catalog record visible to the current operator. */
        readonly CatalogId: components["schemas"]["Uuid"];
        /** @description Excursion pickup point visible to the current operator. */
        readonly ExcursionPickupId: components["schemas"]["Uuid"];
        /** @description Filter by record activation status. */
        readonly CatalogActive: "true" | "false";
        /** @description Literal normalized substring of name or code, or a place alias. */
        readonly CatalogText: string;
        /** @description Filter places by exact type. */
        readonly CatalogType: components["schemas"]["CatalogPlaceType"];
        /** @description Places belonging to this zone today in America/Santo_Domingo. */
        readonly CatalogZone: components["schemas"]["Uuid"];
        /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
        readonly Csrf: string;
        /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
        readonly Membership: components["schemas"]["Uuid"];
        readonly TargetMembership: components["schemas"]["Uuid"];
        /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
        readonly Page: number;
    };
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    readonly listFinancePeriods: {
        readonly parameters: {
            readonly query?: {
                /** @description Filter by status. */
                readonly status?: "open" | "closed";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Accounting months */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePeriodPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly openFinancePeriod: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinancePeriodOpen"];
            };
        };
        readonly responses: {
            /** @description Open month */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePeriodResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly closeFinancePeriod: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinancePeriodClosure"];
            };
        };
        readonly responses: {
            /** @description Closed month */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePeriodResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinancePeriodReopening: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinancePeriodHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Month changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePeriodHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceApprovals: {
        readonly parameters: {
            readonly query?: {
                /** @description Filter by status. */
                readonly status?: "pending" | "approved" | "rejected";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Requests */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly decideFinanceApproval: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceDecision"];
            };
        };
        readonly responses: {
            /** @description Decided request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceBillableServices: {
        readonly parameters: {
            readonly query: {
                /** @description First day of the fortnight. */
                readonly fortnight_start: string;
                /** @description Only the services of this agency. Not together with customer. */
                readonly agency_id?: components["schemas"]["Uuid"];
                /** @description Only the sales without agency. */
                readonly customer?: "direct";
                /** @description Only this currency, plus the services without a price. */
                readonly currency?: "DOP" | "USD";
                /** @description Only this branch. */
                readonly branch_id?: string;
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Pending services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBillableServicePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly previewFinanceInvoice: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceInvoicePreviewRequest"];
            };
        };
        readonly responses: {
            /** @description Proposed invoice */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceInvoicePreviewResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceInvoices: {
        readonly parameters: {
            readonly query?: {
                /** @description First invoice day included. */
                readonly from?: string;
                /** @description Last invoice day included. */
                readonly to?: string;
                /** @description Only this agency. */
                readonly agency_id?: components["schemas"]["Uuid"];
                /** @description Only this currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Issued invoices */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceInvoicePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly issueFinanceInvoice: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceInvoiceIssue"];
            };
        };
        readonly responses: {
            /** @description Issued invoice */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceInvoiceResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceInvoiceExceptions: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Changed services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceInvoiceExceptionPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceInvoice: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Invoice with its services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceInvoiceDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceCreditNotes: {
        readonly parameters: {
            readonly query?: {
                /** @description Filter by status. */
                readonly status?: "pending" | "issued" | "rejected";
                /** @description Only this invoice. */
                readonly invoice_id?: components["schemas"]["Uuid"];
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Credit notes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceCreditNotePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceCreditNote: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceCreditNoteRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceCreditNoteResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceCreditNote: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Credit note with its services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceCreditNoteDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceReceiptBranches: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Branches */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceReceiptBranchesResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly findFinanceDirectSale: {
        readonly parameters: {
            readonly query: {
                /** @description Reservation code. */
                readonly code: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Direct sale */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceDirectSaleResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceReceipts: {
        readonly parameters: {
            readonly query?: {
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Only this agency. */
                readonly agency_id?: components["schemas"]["Uuid"];
                /** @description Only this direct sale. */
                readonly reservation_id?: components["schemas"]["Uuid"];
                /** @description Only the boxes and banks of this branch. */
                readonly branch_id?: string;
                /** @description Filter by method. */
                readonly method?: "cash" | "transfer" | "terminal";
                /** @description True for the ones with money left to apply. */
                readonly unapplied?: "true" | "false";
                /** @description Filter by currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Filter by status. */
                readonly status?: "registered" | "reversed";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Receipts */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceReceiptPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly registerFinanceReceipt: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReceiptRequest"];
            };
        };
        readonly responses: {
            /** @description Registered receipt */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceReceiptResponse"];
                };
            };
            /** @description Operation conflict, or a day that cannot be posted */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceReceiptConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceReceipt: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Receipt */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceReceiptDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly downloadFinanceReceipt: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceInvoiceDownload"];
            };
        };
        readonly responses: {
            /** @description Receipt document */
            readonly 200: {
                headers: {
                    readonly "Content-Disposition"?: string;
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/pdf": string;
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceReceiptReversal: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly applyFinanceReceipt: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceApplicationRequest"];
            };
        };
        readonly responses: {
            /** @description Application */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceReceiptApplicationResponse"];
                };
            };
            /** @description Operation conflict, or a month that cannot be posted */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApplicationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceReceiptApplications: {
        readonly parameters: {
            readonly query?: {
                /** @description Applications of this receipt. */
                readonly receipt_id?: components["schemas"]["Uuid"];
                /** @description Applications to this invoice. */
                readonly invoice_id?: components["schemas"]["Uuid"];
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Applications */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceReceiptApplicationPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceApplicationRelease: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceInvoiceBalances: {
        readonly parameters: {
            readonly query?: {
                /** @description Only this invoice. */
                readonly invoice_id?: components["schemas"]["Uuid"];
                /** @description Only this agency. */
                readonly agency_id?: components["schemas"]["Uuid"];
                /** @description Only this direct sale. */
                readonly reservation_id?: components["schemas"]["Uuid"];
                /** @description Filter by currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Open while something is left to collect. */
                readonly status?: "open" | "settled";
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description True for open invoices past their due date today in America/Santo_Domingo. */
                readonly overdue?: "true" | "false";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Balances */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceInvoiceBalancePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceCustomerStatement: {
        readonly parameters: {
            readonly query: {
                /** @description Agency. */
                readonly agency_id?: components["schemas"]["Uuid"];
                /** @description Reservation of a direct sale. */
                readonly reservation_id?: components["schemas"]["Uuid"];
                /** @description Currency of the statement. */
                readonly currency: "DOP" | "USD";
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Statement */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceStatementPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceReceivablesAging: {
        readonly parameters: {
            readonly query?: {
                /** @description Only this agency. */
                readonly agency_id?: components["schemas"]["Uuid"];
                /** @description Only this direct sale. */
                readonly reservation_id?: components["schemas"]["Uuid"];
                /** @description Filter by currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Aging */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceAgingPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinancePaymentTerms: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Current payment terms */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePaymentTermsResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly saveFinancePaymentTerms: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinancePaymentTermsInput"];
            };
        };
        readonly responses: {
            /** @description Saved payment terms */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePaymentTermsResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinancePaymentTermsHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Saved payment term revisions */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePaymentTermsHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly downloadFinanceCreditNote: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceInvoiceDownload"];
            };
        };
        readonly responses: {
            /** @description Credit note document */
            readonly 200: {
                headers: {
                    readonly "Content-Disposition"?: string;
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/pdf": string;
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly downloadFinanceInvoice: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceInvoiceDownload"];
            };
        };
        readonly responses: {
            /** @description Invoice document */
            readonly 200: {
                headers: {
                    readonly "Content-Disposition"?: string;
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/pdf": string;
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceExchangeRates: {
        readonly parameters: {
            readonly query?: {
                /** @description First day included. */
                readonly from?: string;
                /** @description Last day included. */
                readonly to?: string;
                /** @description Filter by status. */
                readonly status?: "proposed" | "approved";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Daily rates */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExchangeRatePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly proposeFinanceExchangeRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceExchangeRateCreate"];
            };
        };
        readonly responses: {
            /** @description Proposed rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExchangeRateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceExchangeRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Daily rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExchangeRateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseFinanceExchangeRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceExchangeRateRevision"];
            };
        };
        readonly responses: {
            /** @description Corrected rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExchangeRateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly approveFinanceExchangeRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceApproval"];
            };
        };
        readonly responses: {
            /** @description Approved rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExchangeRateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceExchangeRateHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Rate changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExchangeRateHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceDeposits: {
        readonly parameters: {
            readonly query?: {
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Only this branch. */
                readonly branch_id?: string;
                /** @description Only this currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Filter by status. */
                readonly status?: "registered" | "reversed";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Deposits */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceDepositPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly registerFinanceDeposit: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceDepositCreate"];
            };
        };
        readonly responses: {
            /** @description Registered deposit */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceDepositResponse"];
                };
            };
            /** @description Operation conflict, with what can be done about it */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceDepositConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceDeposit: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Deposit */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceDepositDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceDepositReversal: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly findFinanceExpenseReservation: {
        readonly parameters: {
            readonly query: {
                /** @description Reservation code. */
                readonly code: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Reservation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceDirectSaleResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceExpenses: {
        readonly parameters: {
            readonly query?: {
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Only this branch. */
                readonly branch_id?: string;
                /** @description Only this currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Filter by method. */
                readonly method?: "cash" | "transfer";
                /** @description Filter by category. */
                readonly category?: "vehicle_wash" | "souvenirs" | "fuel" | "tolls" | "parking" | "other";
                /** @description True for expenses registered without a receipt. */
                readonly without_receipt?: "true" | "false";
                /** @description Filter by status. */
                readonly status?: "registered" | "voided";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Expenses */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExpensePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly registerFinanceExpense: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceExpenseCreate"];
            };
        };
        readonly responses: {
            /** @description Registered expense */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExpenseResponse"];
                };
            };
            /** @description Operation conflict, with what can be done about it */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExpenseConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceExpense: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Expense */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceExpenseDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceExpenseVoid: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceCashClosings: {
        readonly parameters: {
            readonly query?: {
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Only this branch. */
                readonly branch_id?: string;
                /** @description Only this currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Filter by status. */
                readonly status?: "closed" | "reopened";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Cash closings */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceCashClosingPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly closeFinanceCashBox: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceCashClosingCreate"];
            };
        };
        readonly responses: {
            /** @description Closed day */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceCashClosingResponse"];
                };
            };
            /** @description Operation conflict, with what can be done about it */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceCashClosingConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceCashClosing: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Cash closing */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceCashClosingDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceCashAdjustment: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceCashReopening: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceTreasuryBoxes: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Cash boxes and banks */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceTreasuryBoxesResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceTreasuryMovements: {
        readonly parameters: {
            readonly query: {
                /** @description Branch of the box. */
                readonly branch_id: string;
                /** @description Cash box or bank. */
                readonly type: "cash" | "bank";
                /** @description Currency of the box. */
                readonly currency: "DOP" | "USD";
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Movements */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceTreasuryMovementPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinancePayableServices: {
        readonly parameters: {
            readonly query: {
                /** @description First day of service, included. */
                readonly from: string;
                /** @description Last day of service, included. Up to 92 days in all. */
                readonly to: string;
                /** @description Only this supplier. */
                readonly supplier_id?: components["schemas"]["Uuid"];
                /** @description Only this branch. */
                readonly branch_id?: string;
                /** @description Only this currency, plus the services without an agreed cost. */
                readonly currency?: "DOP" | "USD";
                /** @description Completed services by default. Use no_show to list no-shows separately. */
                readonly execution_status?: "completed" | "no_show";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Services to settle */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePayableServicePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly applyFinanceSupplierAdvance: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceApplicationRequest"];
            };
        };
        readonly responses: {
            /** @description Application */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierAdvanceResponse"];
                };
            };
            /** @description Operation conflict, or a month that cannot be posted */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierAdvanceConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceSupplierApplications: {
        readonly parameters: {
            readonly query?: {
                /** @description Applications of this payment. */
                readonly payment_id?: components["schemas"]["Uuid"];
                /** @description Applications to this invoice. */
                readonly invoice_id?: components["schemas"]["Uuid"];
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Applications */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierAdvancePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceSupplierApplicationRelease: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceSupplierPayments: {
        readonly parameters: {
            readonly query?: {
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Only this supplier. */
                readonly supplier_id?: components["schemas"]["Uuid"];
                /** @description Only this branch. */
                readonly branch_id?: string;
                /** @description Only this currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Filter by status. */
                readonly status?: "pending" | "posted" | "rejected" | "reversed";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List payments to suppliers */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierPaymentPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly registerFinanceSupplierPayment: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceSupplierPaymentCreate"];
            };
        };
        readonly responses: {
            /** @description Record a supplier payment for approval */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierPaymentResponse"];
                };
            };
            /** @description Operation conflict, with what can be done about it */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierPaymentConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinancePendingCashPayments: {
        readonly parameters: {
            readonly query: {
                /** @description Branch of the cash box. */
                readonly branch_id: string;
                /** @description Currency of the cash box. */
                readonly currency: "DOP" | "USD";
                /** @description Closing day, included. */
                readonly through: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Check for pending payments before counting cash */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePendingCashResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceSupplierPayment: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read a supplier payment and its allocations */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierPaymentDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceSupplierPaymentReversal: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Request a supplier payment reversal */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceSupplierApplications: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read the applications affected by a decision */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierApplicationsResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceSupplierInvoices: {
        readonly parameters: {
            readonly query?: {
                /** @description First day of the invoice, included. */
                readonly from?: string;
                /** @description Last day of the invoice, included. */
                readonly to?: string;
                /** @description Only this supplier. */
                readonly supplier_id?: components["schemas"]["Uuid"];
                /** @description Only this currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Filter by status. */
                readonly status?: "pending" | "registered" | "rejected" | "voided";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Supplier invoices */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierInvoicePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly registerFinanceSupplierInvoice: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceSupplierInvoiceCreate"];
            };
        };
        readonly responses: {
            /** @description Registered invoice, or pending of a second person */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierInvoiceResponse"];
                };
            };
            /** @description Operation conflict, with what can be done about it */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierInvoiceConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceSupplierInvoiceExceptions: {
        readonly parameters: {
            readonly query: {
                /** @description First day of service, included. */
                readonly from: string;
                /** @description Last day of service, included. Up to 92 days in all. */
                readonly to: string;
                /** @description Only this supplier. */
                readonly supplier_id?: components["schemas"]["Uuid"];
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Services that changed */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierInvoiceExceptionPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceSupplierInvoice: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Supplier invoice with its services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierInvoiceDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceSupplierInvoiceVoid: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceSupplierInvoiceBalances: {
        readonly parameters: {
            readonly query?: {
                /** @description Only this invoice. */
                readonly invoice_id?: components["schemas"]["Uuid"];
                /** @description Only this supplier. */
                readonly supplier_id?: components["schemas"]["Uuid"];
                /** @description Filter by currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Open while something is left to pay. */
                readonly status?: "open" | "settled";
                /** @description First day of the invoice, included. */
                readonly from?: string;
                /** @description Last day of the invoice, included. */
                readonly to?: string;
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Supplier invoice balances */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierInvoiceBalancePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinancePayablesAging: {
        readonly parameters: {
            readonly query?: {
                /** @description Only this supplier. */
                readonly supplier_id?: components["schemas"]["Uuid"];
                /** @description Filter by currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Payables aging */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinancePayablesAgingPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceSupplierStatement: {
        readonly parameters: {
            readonly query: {
                /** @description Supplier. */
                readonly supplier_id: components["schemas"]["Uuid"];
                /** @description Currency of the statement. */
                readonly currency: "DOP" | "USD";
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Supplier statement */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceSupplierStatementPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceBankReconciliations: {
        readonly parameters: {
            readonly query?: {
                /** @description First day, included. */
                readonly from?: string;
                /** @description Last day, included. */
                readonly to?: string;
                /** @description Only this branch. */
                readonly branch_id?: string;
                /** @description Only this currency. */
                readonly currency?: "DOP" | "USD";
                /** @description Filter by status. */
                readonly status?: "open" | "closed" | "discarded";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Bank reconciliations */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBankReconciliationPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly openFinanceBankReconciliation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceBankReconciliationCreate"];
            };
        };
        readonly responses: {
            /** @description Open reconciliation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBankReconciliationResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceBankReconciliation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Bank reconciliation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBankReconciliationDetailResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseFinanceBankReconciliation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceBankReconciliationRevision"];
            };
        };
        readonly responses: {
            /** @description Changed reconciliation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBankReconciliationResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceBankReconciliationMovements: {
        readonly parameters: {
            readonly query: {
                /** @description The ones that appear in the statement or the ones that do not yet. */
                readonly state: "marked" | "in_transit";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Movements */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceTreasuryMovementPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly closeFinanceBankReconciliation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceBankReconciliationCommand"];
            };
        };
        readonly responses: {
            /** @description Closed reconciliation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBankReconciliationResponse"];
                };
            };
            /** @description Operation conflict, with what can be done about it */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBankReconciliationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly discardFinanceBankReconciliation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceBankReconciliationCommand"];
            };
        };
        readonly responses: {
            /** @description Discarded reconciliation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBankReconciliationResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestFinanceBankReopening: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceReopeningRequest"];
            };
        };
        readonly responses: {
            /** @description Pending request */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceApprovalRequestResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listFinanceEntries: {
        readonly parameters: {
            readonly query?: {
                /** @description First day included. */
                readonly from?: string;
                /** @description Last day included. */
                readonly to?: string;
                /** @description Filter by journal role. */
                readonly journal?: string;
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Posted entries */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceEntryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly exportFinanceEntries: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["FinanceEntriesExportRequest"];
            };
        };
        readonly responses: {
            /** @description Posted ledger lines CSV */
            readonly 200: {
                headers: {
                    readonly "Content-Disposition"?: string;
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "text/csv; charset=UTF-8": string;
                };
            };
            /** @description Operation conflict or export line limit exceeded */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceEntriesExportConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceEntry: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Posted entry */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceEntryResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceTrialBalance: {
        readonly parameters: {
            readonly query: {
                /** @description First day included. */
                readonly from: string;
                /** @description Last day included. */
                readonly to: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Trial balance */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceTrialBalanceResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceIncomeStatement: {
        readonly parameters: {
            readonly query: {
                /** @description First day included. */
                readonly from: string;
                /** @description Last day included. */
                readonly to: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Income statement */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceIncomeStatementResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceBalanceSheet: {
        readonly parameters: {
            readonly query: {
                /** @description Last day included. */
                readonly as_of: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Balance sheet */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceBalanceSheetResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getFinanceCashFlow: {
        readonly parameters: {
            readonly query: {
                /** @description First day included. */
                readonly from: string;
                /** @description Last day included. */
                readonly to: string;
                /** @description Optional branch filter. */
                readonly branch_id?: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Accounting cash flow */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["FinanceCashFlowResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listExcursions: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                readonly name?: string;
                /** @description Filter by record activation status. */
                readonly active?: components["parameters"]["CatalogActive"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List excursions */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createExcursion: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ExcursionCreate"];
            };
        };
        readonly responses: {
            /** @description Created excursion */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionResponse"];
                };
            };
            /** @description Revision, duplicate name, existing id or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getExcursion: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Excursion detail */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseExcursion: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ExcursionRevision"];
            };
        };
        readonly responses: {
            /** @description Revised excursion */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionResponse"];
                };
            };
            /** @description Revision, duplicate name or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getExcursionHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List excursion changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getExcursionAvailability: {
        readonly parameters: {
            readonly query: {
                readonly date: string;
                readonly adults: string;
                readonly children: string;
                readonly infants: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Excursion availability evaluation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionAvailabilityResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly resolveExcursionPickup: {
        readonly parameters: {
            readonly query: {
                readonly place_id: components["schemas"]["Uuid"];
                /** @description Optional active shift belonging to this excursion. */
                readonly shift_id?: components["schemas"]["Uuid"];
                readonly supplier_id?: components["schemas"]["Uuid"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Resolved active pickup point or null */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionPickupResolutionResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listExcursionPickups: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                readonly place_id?: components["schemas"]["Uuid"];
                readonly shift_id?: components["schemas"]["Uuid"];
                /** @description Filter by record activation status. */
                readonly active?: components["parameters"]["CatalogActive"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List excursion pickups */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionPickupPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createExcursionPickup: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ExcursionPickupCreate"];
            };
        };
        readonly responses: {
            /** @description Created excursion pickup point */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionPickupResponse"];
                };
            };
            /** @description Duplicate active pickup slot, existing id, revision or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getExcursionPickup: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
                /** @description Excursion pickup point visible to the current operator. */
                readonly pickup: components["parameters"]["ExcursionPickupId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Excursion pickup point */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionPickupResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseExcursionPickup: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
                /** @description Excursion pickup point visible to the current operator. */
                readonly pickup: components["parameters"]["ExcursionPickupId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ExcursionPickupRevision"];
            };
        };
        readonly responses: {
            /** @description Revised excursion pickup point */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionPickupResponse"];
                };
            };
            /** @description Duplicate active pickup slot, revision or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getExcursionPickupHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
                /** @description Excursion pickup point visible to the current operator. */
                readonly pickup: components["parameters"]["ExcursionPickupId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List excursion pickup changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionPickupHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listOperationServices: {
        readonly parameters: {
            readonly query: {
                readonly date: string;
                readonly planning_status?: "unassigned" | "assigned";
                readonly execution_status?: "pending" | "in_progress" | "completed" | "no_show";
                readonly type?: "transfer" | "excursion";
                readonly mode?: "private" | "shared";
                readonly closed?: "true" | "false";
                readonly driver_id?: components["schemas"]["Uuid"];
                readonly vehicle_id?: components["schemas"]["Uuid"];
                readonly supplier_id?: components["schemas"]["Uuid"];
                readonly indicator?: "unassigned" | "route_changed" | "resource_conflict" | "unregularized" | "next_60" | "next_120" | "overdue" | "no_show" | "unplanned";
                readonly sort?: "time" | "priority";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Daily operational services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationDayPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationService: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Operational service */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationServiceResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationServiceCosts: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Paginated cost history */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationServiceCostPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly chooseOperationServiceCost: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationServiceCostChoice"];
            };
        };
        readonly responses: {
            /** @description Recorded cost */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationServiceCostResponse"];
                };
            };
            /** @description Revision, operation or state conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationServiceCostOptions: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Rates to choose from */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationServiceCostOptionsResponse"];
                };
            };
            /** @description Revision, operation or state conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listOperationServiceCosts: {
        readonly parameters: {
            readonly query: {
                readonly from: string;
                readonly to: string;
                readonly supplier_id?: components["schemas"]["Uuid"];
                readonly status?: "agreed" | "rule_pending" | "ambiguous" | "none" | "unresolved";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Paginated supplier services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationSupplierServicePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationServiceEvents: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Paginated mission events */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationEventPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listOperationUnplannedServices: {
        readonly parameters: {
            readonly query?: {
                readonly regularization_status?: "pending" | "investigating" | "regularized" | "rejected";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Unplanned services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationUnplannedServicePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createOperationUnplannedService: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationUnplannedServiceInput"];
            };
        };
        readonly responses: {
            /** @description Recorded service */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationUnplannedServiceResponse"];
                };
            };
            /** @description Operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationRegularizationEvents: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Regularization history */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationRegularizationEventPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly regularizeOperationUnplannedService: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationRegularizationInput"];
            };
        };
        readonly responses: {
            /** @description Updated service */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationUnplannedServiceResponse"];
                };
            };
            /** @description Revision, status or route conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listOperationSuppliers: {
        readonly parameters: {
            readonly query?: {
                readonly service?: "transport" | "excursion";
                readonly excursion_id?: components["schemas"]["Uuid"];
                readonly mission_id?: components["schemas"]["Uuid"];
                readonly supplier_id?: components["schemas"]["Uuid"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Available operational suppliers */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationSupplierList"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listOperationDrivers: {
        readonly parameters: {
            readonly query?: {
                /** @description Matches the name. */
                readonly q?: string;
                readonly active?: "true" | "false";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Own drivers */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationDriverPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createOperationDriver: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationDriverCreate"];
            };
        };
        readonly responses: {
            /** @description Created driver */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationDriverResponse"];
                };
            };
            /** @description Revision or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationDriver: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Driver */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationDriverResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseOperationDriver: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationDriverRevision"];
            };
        };
        readonly responses: {
            /** @description Updated driver */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationDriverResponse"];
                };
            };
            /** @description Revision or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationDriverHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Driver changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationDriverHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listOperationVehicles: {
        readonly parameters: {
            readonly query?: {
                /** @description Matches the name or plate. */
                readonly q?: string;
                readonly active?: "true" | "false";
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Own vehicles */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationVehiclePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createOperationVehicle: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationVehicleCreate"];
            };
        };
        readonly responses: {
            /** @description Created vehicle */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationVehicleResponse"];
                };
            };
            /** @description Revision or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationVehicle: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Vehicle */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationVehicleResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseOperationVehicle: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationVehicleRevision"];
            };
        };
        readonly responses: {
            /** @description Updated vehicle */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationVehicleResponse"];
                };
            };
            /** @description Revision or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getOperationVehicleHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Vehicle changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationVehicleHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listOperationMissionResources: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Drivers and vehicles with eligibility */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationMissionResourcesResponse"];
                };
            };
            /** @description The mission no longer admits an assignment */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly assignOperationMission: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationAssignInput"];
            };
        };
        readonly responses: {
            /** @description Updated operational service after assignment change */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationServiceResponse"];
                };
            };
            /** @description Revision, operation or state transition conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly transitionOperationMission: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationTransitionInput"];
            };
        };
        readonly responses: {
            /** @description Updated operational service after execution transition */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationServiceResponse"];
                };
            };
            /** @description Revision, operation or state transition conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviewOperationMissionRoute: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationRouteReviewInput"];
            };
        };
        readonly responses: {
            /** @description Updated operational service after route review */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationServiceResponse"];
                };
            };
            /** @description Revision, operation or state conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly recordOperationMissionNoShow: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["OperationNoShowInput"];
            };
        };
        readonly responses: {
            /** @description Updated operational service marked as no_show */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationServiceResponse"];
                };
            };
            /** @description Revision, operation or state transition conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["OperationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listReservations: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                readonly date_from?: string;
                readonly date_to?: string;
                readonly code?: string;
                readonly holder?: string;
                readonly agency_id?: components["schemas"]["Uuid"];
                readonly mode?: "private" | "shared";
                readonly rate_status?: "authorized" | "pending";
                readonly type?: "transfer" | "excursion";
                readonly status?: components["schemas"]["ReservationStatus"];
                /** @description Search criterion. Clients must tolerate new values. */
                readonly search_by?: components["schemas"]["ReservationSearchCriterion"];
                /** @description Text for search_by; at least two characters other than spaces. */
                readonly search?: string;
                /** @description Destination text, required only with search_by=origin_destination; search is then the origin. */
                readonly search_destination?: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List reservations */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createReservation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ReservationCreate"];
            };
        };
        readonly responses: {
            /** @description Created reservation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationResponse"];
                };
            };
            /** @description Generic revision, existing id, operation or rate resolution conflict without exposing another reservation's data */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            /** @description Invalid reservation input */
            readonly 422: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationValidationError"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listReservationRepresentatives: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Active operator representatives */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationRepresentativeList"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getReservationCalendar: {
        readonly parameters: {
            readonly query: {
                readonly date_from: string;
                readonly date_to: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Count reservation services by day */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationCalendarSummary"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listReservationCalendarDay: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                readonly include_cancelled?: "true" | "false";
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly date: string;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List reservation services of a day */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationCalendarPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getReservation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Transfer reservation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseReservation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ReservationRevision"];
            };
        };
        readonly responses: {
            /** @description Revised reservation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationResponse"];
                };
            };
            /** @description Revision, operation or rate resolution conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            /** @description Invalid reservation input */
            readonly 422: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationValidationError"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly suspendReservation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ReservationSuspendInput"];
            };
        };
        readonly responses: {
            /** @description Suspended reservation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationResponse"];
                };
            };
            /** @description Revision, operation, status or operational service conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            /** @description Invalid reservation input */
            readonly 422: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationValidationError"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reactivateReservation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ReservationRevision"];
            };
        };
        readonly responses: {
            /** @description Reactivated reservation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationResponse"];
                };
            };
            /** @description Revision, operation, status, schedule, availability or rate conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            /** @description Invalid reservation input */
            readonly 422: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationValidationError"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly cancelReservation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ReservationCancelInput"];
            };
        };
        readonly responses: {
            /** @description Cancelled reservation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationResponse"];
                };
            };
            /** @description Revision, operation, status or operational service conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            /** @description Invalid reservation input */
            readonly 422: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationValidationError"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly restoreReservation: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ReservationRestoreInput"];
            };
        };
        readonly responses: {
            /** @description Restored reservation */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationResponse"];
                };
            };
            /** @description Revision, operation, status, source revision, rate or operational service conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            /** @description Invalid restore input or obsolete reference */
            readonly 422: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationValidationError"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getReservationVoucherSettings: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Current voucher settings */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationVoucherSettingsResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly saveReservationVoucherSettings: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ReservationVoucherSettingsInput"];
            };
        };
        readonly responses: {
            /** @description Saved revision */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationVoucherSettingsResponse"];
                };
            };
            /** @description Revision or operation conflict */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            /** @description Invalid input */
            readonly 422: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationVoucherSettingsValidationError"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getReservationVoucherSettingsHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Saved revisions */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationVoucherSettingsHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getReservationVoucher: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Allowlisted external voucher projection */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationVoucherResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly issueReservationVoucher: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ReservationVoucherIssueInput"];
            };
        };
        readonly responses: {
            /** @description Recorded issue */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationVoucherIssueResponse"];
                };
            };
            /** @description Revision or operation conflict, or voucher_unavailable */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            /** @description Invalid input */
            readonly 422: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationValidationError"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly downloadReservationVoucher: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
                readonly issue: components["schemas"]["Uuid"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Issued voucher */
            readonly 200: {
                headers: {
                    readonly "Content-Disposition"?: string;
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/pdf": string;
                };
            };
            /** @description Revision or operation conflict, or voucher_unavailable */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getReservationOperationalStatus: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Operational status of the reservation services */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationOperationalStatusResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getReservationHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List reservation changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ReservationHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listExcursionRates: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                readonly excursion_id?: components["schemas"]["Uuid"];
                readonly shift_id?: components["schemas"]["Uuid"];
                readonly agency_id?: components["schemas"]["Uuid"];
                readonly charge_unit?: "person" | "group" | "unit";
                readonly currency?: "USD" | "DOP" | "EUR";
                /** @description Effective availability, including the canonical partner and the parent agency. */
                readonly active?: components["parameters"]["PartyActive"];
                readonly valid_on?: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List excursion rates */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionRatePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createExcursionRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ExcursionRateCreate"];
            };
        };
        readonly responses: {
            /** @description Create excursion rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionRateResponse"];
                };
            };
            /** @description Revision or operation conflict, or an overlapping active rate with existing_id */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionRateConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getExcursionRateOptions: {
        readonly parameters: {
            readonly query: {
                readonly excursion_id: components["schemas"]["Uuid"];
                readonly shift_id: components["schemas"]["Uuid"];
                readonly agency_id?: components["schemas"]["Uuid"];
                readonly date: string;
                readonly adults: string;
                readonly children: string;
                readonly infants: string;
                /** @description Units to price in unit rates, from 1 to 2997. A rate that needs more units to carry every passenger uses its own minimum, so read the priced quantity from the quote line. Person and group rates ignore it. */
                readonly units?: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Find authorized excursion rate options */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionRateOptions"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getExcursionRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read excursion rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionRateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseExcursionRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["ExcursionRateRevision"];
            };
        };
        readonly responses: {
            /** @description Revise excursion rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionRateResponse"];
                };
            };
            /** @description Revision or operation conflict, or an overlapping active rate with existing_id */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionRateConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getExcursionRateHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List excursion rate changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["ExcursionRateHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listTransferRates: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                readonly origin_id?: components["schemas"]["Uuid"];
                readonly zone_id?: components["schemas"]["Uuid"];
                readonly mode?: "private" | "shared";
                readonly agency_id?: components["schemas"]["Uuid"];
                /** @description Effective availability, including the canonical partner and the parent agency. */
                readonly active?: components["parameters"]["PartyActive"];
                readonly valid_on?: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List transfer rates */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["TransferRatePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createTransferRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["TransferRateCreate"];
            };
        };
        readonly responses: {
            /** @description Create transfer rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["TransferRateResponse"];
                };
            };
            /** @description Revision or operation conflict, or an overlapping active rate with existing_id */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["TransferRateConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getTransferRateOptions: {
        readonly parameters: {
            readonly query: {
                readonly origin_id: components["schemas"]["Uuid"];
                readonly zone_id: components["schemas"]["Uuid"];
                readonly mode: "private" | "shared";
                readonly agency_id?: components["schemas"]["Uuid"];
                readonly date: string;
                readonly passengers: number;
                /** @description Transfer direction: arrival (hub to zone, default) or departure (zone to hub, requiring applies_both_directions). On departure, one-way agency rates do not apply and bidirectional general rates remain available (provisional rule pending owner confirmation). */
                readonly direction?: "arrival" | "departure";
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Find authorized transfer rate options */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["TransferRateOptions"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getTransferRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read transfer rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["TransferRateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseTransferRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["TransferRateRevision"];
            };
        };
        readonly responses: {
            /** @description Revise transfer rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["TransferRateResponse"];
                };
            };
            /** @description Revision or operation conflict, or an overlapping active rate with existing_id */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["TransferRateConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getTransferRateHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List transfer rate changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["TransferRateHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listSupplierTransferRates: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                readonly origin_id?: components["schemas"]["Uuid"];
                readonly zone_id?: components["schemas"]["Uuid"];
                readonly mode?: "private" | "shared";
                readonly supplier_id?: components["schemas"]["Uuid"];
                /** @description Effective availability, including the canonical partner and the parent agency. */
                readonly active?: components["parameters"]["PartyActive"];
                readonly valid_on?: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List supplier transfer rates */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierTransferRatePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createSupplierTransferRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["SupplierTransferRateCreate"];
            };
        };
        readonly responses: {
            /** @description Create supplier transfer rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierTransferRateResponse"];
                };
            };
            /** @description Revision or operation conflict, or an overlapping active rate with existing_id */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierTransferRateConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getSupplierTransferRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read supplier transfer rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierTransferRateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseSupplierTransferRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["SupplierTransferRateRevision"];
            };
        };
        readonly responses: {
            /** @description Revise supplier transfer rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierTransferRateResponse"];
                };
            };
            /** @description Revision or operation conflict, or an overlapping active rate with existing_id */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierTransferRateConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getSupplierTransferRateHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List supplier transfer rate changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierTransferRateHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listSupplierExcursionRates: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                readonly excursion_id?: components["schemas"]["Uuid"];
                readonly shift_id?: components["schemas"]["Uuid"];
                readonly supplier_id?: components["schemas"]["Uuid"];
                readonly charge_unit?: "person" | "group" | "unit";
                readonly currency?: "USD" | "DOP";
                /** @description Effective availability, including the canonical partner and the parent agency. */
                readonly active?: components["parameters"]["PartyActive"];
                readonly valid_on?: string;
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List supplier excursion rates */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierExcursionRatePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createSupplierExcursionRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["SupplierExcursionRateCreate"];
            };
        };
        readonly responses: {
            /** @description Create supplier excursion rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierExcursionRateResponse"];
                };
            };
            /** @description Revision or operation conflict, or an overlapping active rate with existing_id */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierExcursionRateConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getSupplierExcursionRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read supplier excursion rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierExcursionRateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseSupplierExcursionRate: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["SupplierExcursionRateRevision"];
            };
        };
        readonly responses: {
            /** @description Revise supplier excursion rate */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierExcursionRateResponse"];
                };
            };
            /** @description Revision or operation conflict, or an overlapping active rate with existing_id */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierExcursionRateConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getSupplierExcursionRateHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List supplier excursion rate changes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupplierExcursionRateHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listPartyAgencies: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                /** @description Effective availability, including the canonical partner and the parent agency. */
                readonly active?: components["parameters"]["PartyActive"];
                /** @description Literal normalized substring of the canonical name. */
                readonly q?: components["parameters"]["PartyText"];
                /** @description Filter by agency reference policy. */
                readonly reference_policy?: components["parameters"]["PartyReferencePolicy"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List agency profiles */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyAgencyPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createPartyAgency: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PartyAgencyCreateInput"];
            };
        };
        readonly responses: {
            /** @description Create agency profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyAgencyProfileResponse"];
                };
            };
            /** @description Conflict or matching canonical partner ID */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getPartyAgency: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read agency profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyAgencyResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly revisePartyAgency: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PartyAgencyReviseInput"];
            };
        };
        readonly responses: {
            /** @description Revise agency profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyAgencyProfileResponse"];
                };
            };
            /** @description Conflict or matching canonical partner ID */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getPartyAgencyHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read agency history */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyAgencyHistory"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listPartyContacts: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                /** @description Effective availability, including the canonical partner and the parent agency. */
                readonly active?: components["parameters"]["PartyActive"];
                /** @description Literal normalized substring of the canonical name. */
                readonly q?: components["parameters"]["PartyText"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Agency profile that owns the contact. */
                readonly agency: components["parameters"]["PartyAgencyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List contact profiles */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyContactPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createPartyContact: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Agency profile that owns the contact. */
                readonly agency: components["parameters"]["PartyAgencyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PartyContactCreateInput"];
            };
        };
        readonly responses: {
            /** @description Create contact profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyContactProfileResponse"];
                };
            };
            /** @description Conflict or matching canonical partner ID */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getPartyContact: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Agency profile that owns the contact. */
                readonly agency: components["parameters"]["PartyAgencyId"];
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read contact profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyContactResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly revisePartyContact: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Agency profile that owns the contact. */
                readonly agency: components["parameters"]["PartyAgencyId"];
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PartyContactReviseInput"];
            };
        };
        readonly responses: {
            /** @description Revise contact profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyContactProfileResponse"];
                };
            };
            /** @description Conflict or matching canonical partner ID */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getPartyContactHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Agency profile that owns the contact. */
                readonly agency: components["parameters"]["PartyAgencyId"];
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read contact history */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyContactHistory"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listPartySuppliers: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                /** @description Effective availability, including the canonical partner and the parent agency. */
                readonly active?: components["parameters"]["PartyActive"];
                /** @description Literal normalized substring of the canonical name. */
                readonly q?: components["parameters"]["PartyText"];
                /** @description Filter by supplier service. */
                readonly service?: components["parameters"]["PartyService"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List supplier profiles */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartySupplierPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createPartySupplier: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PartySupplierCreateInput"];
            };
        };
        readonly responses: {
            /** @description Create supplier profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartySupplierProfileResponse"];
                };
            };
            /** @description Conflict or matching canonical partner ID */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getPartySupplier: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read supplier profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartySupplierResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly revisePartySupplier: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PartySupplierReviseInput"];
            };
        };
        readonly responses: {
            /** @description Revise supplier profile */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartySupplierProfileResponse"];
                };
            };
            /** @description Conflict or matching canonical partner ID */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartyConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getPartySupplierHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Opaque tourism profile ID. */
                readonly id: components["parameters"]["PartyId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read supplier history */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["PartySupplierHistory"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listCatalogZones: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                /** @description Filter by record activation status. */
                readonly active?: components["parameters"]["CatalogActive"];
                /** @description Literal normalized substring of name or code, or a place alias. */
                readonly q?: components["parameters"]["CatalogText"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List catalog zones */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogZonePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createCatalogZone: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CatalogZoneCreateInput"];
            };
        };
        readonly responses: {
            /** @description Create a catalog zone */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogZoneResponse"];
                };
            };
            /** @description Conflict, with existing record ID for a duplicate. */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getCatalogZone: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read a catalog zone */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogZoneResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseCatalogZone: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CatalogZoneReviseInput"];
            };
        };
        readonly responses: {
            /** @description Revise a catalog zone */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogZoneResponse"];
                };
            };
            /** @description Conflict, with existing record ID for a duplicate. */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getCatalogZoneHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read catalog zone history */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogZoneHistory"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listCatalogPlaces: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
                /** @description Filter by record activation status. */
                readonly active?: components["parameters"]["CatalogActive"];
                /** @description Literal normalized substring of name or code, or a place alias. */
                readonly q?: components["parameters"]["CatalogText"];
                /** @description Filter places by exact type. */
                readonly type?: components["parameters"]["CatalogType"];
                /** @description Places belonging to this zone today in America/Santo_Domingo. */
                readonly zone_id?: components["parameters"]["CatalogZone"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description List catalog places */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogPlacePage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createCatalogPlace: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CatalogPlaceCreateInput"];
            };
        };
        readonly responses: {
            /** @description Create a catalog place */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogPlaceResponse"];
                };
            };
            /** @description Conflict, with existing record ID for a duplicate. */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getCatalogPlace: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read a catalog place */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogPlaceResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseCatalogPlace: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["CatalogPlaceReviseInput"];
            };
        };
        readonly responses: {
            /** @description Revise a catalog place */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogPlaceResponse"];
                };
            };
            /** @description Conflict, with existing record ID for a duplicate. */
            readonly 409: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogConflict"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getCatalogPlaceHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Catalog record visible to the current operator. */
                readonly id: components["parameters"]["CatalogId"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Read catalog place history */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["CatalogPlaceHistory"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly supportGetIdentity: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Private scoped identity projection */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": {
                        readonly data: {
                            readonly user_id: number;
                            readonly operator_id: components["schemas"]["ScopeId"];
                            readonly memberships: readonly components["schemas"]["SupportMembershipContext"][];
                        };
                    };
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly supportListMemberships: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Scoped directory page */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupportMembershipPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly supportCreateMembership: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["SupportMembershipChangeInput"];
            };
        };
        readonly responses: {
            /** @description Committed or identically replayed membership */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupportMembershipResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly supportReviseMembership: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                readonly membership: components["parameters"]["TargetMembership"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["SupportMembershipChangeInput"];
            };
        };
        readonly responses: {
            /** @description Committed or identically replayed revision */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupportMembershipResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly supportGetMembershipHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly membership: components["parameters"]["TargetMembership"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Membership revisions newest first */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupportMembershipHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly supportInviteUser: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["SupportUserInvitationInput"];
            };
        };
        readonly responses: {
            /** @description Committed or identically replayed membership; no credentials */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SupportMembershipResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getSession: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Current session and CSRF token */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SessionResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly login: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["LoginInput"];
            };
        };
        readonly responses: {
            /** @description Authenticated session */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SessionResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly logout: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Unauthenticated session with new CSRF token */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SessionResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly revokeOtherSessions: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": {
                    readonly password: components["schemas"]["LoginPassword"];
                };
            };
        };
        readonly responses: {
            /** @description Current session preserved */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SessionResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly startMfaEnrolment: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["Credentials"];
            };
        };
        readonly responses: {
            /** @description Pending challenge; display secret only for enrolment */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["EnrolmentResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly confirmMfaEnrolment: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": {
                    readonly code: string;
                };
            };
        };
        readonly responses: {
            /** @description Authenticated session and one-time recovery codes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["EnrolmentConfirmation"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly startMfaRecoveryEnrolment: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["MfaRecoveryEnrolmentInput"];
            };
        };
        readonly responses: {
            /** @description Private pending recovery challenge */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["EnrolmentResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly confirmMfaRecoveryEnrolment: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": {
                    readonly code: string;
                };
            };
        };
        readonly responses: {
            /** @description Authenticated session and one-time recovery codes */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["EnrolmentConfirmation"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly requestPasswordRecovery: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": {
                    readonly email: components["schemas"]["Email"];
                };
            };
        };
        readonly responses: {
            /** @description Request accepted without account disclosure */
            readonly 202: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": {
                        readonly data: {
                            /** @constant */
                            readonly status: "reset_link_requested";
                        };
                    };
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly resetPassword: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["PasswordResetInput"];
            };
        };
        readonly responses: {
            /** @description Reset committed; sign in separately */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": {
                        readonly data: {
                            /** @constant */
                            readonly status: "password_reset";
                            readonly csrf_token: string;
                        };
                    };
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getIdentity: {
        readonly parameters: {
            readonly query?: never;
            readonly header?: never;
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Private scoped identity projection */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": {
                        readonly data: {
                            readonly user_id: number;
                            readonly operator_id: components["schemas"]["ScopeId"];
                            readonly memberships: readonly components["schemas"]["MembershipContext"][];
                        };
                    };
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getMembershipContext: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Authorized context */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": {
                        readonly data: components["schemas"]["MembershipContext"];
                    };
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getAuthorizedArea: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly area: "reservations" | "operations" | "sales" | "finance" | "administration";
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Authorized area */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": {
                        readonly data: {
                            readonly area: string;
                            readonly membership_id: components["schemas"]["Uuid"];
                            readonly scope: components["schemas"]["Scope"];
                        };
                    };
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listMemberships: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Scoped directory page */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["MembershipPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly createMembership: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["MembershipChangeInput"];
            };
        };
        readonly responses: {
            /** @description Committed or identically replayed membership */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["MembershipResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly reviseMembership: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path: {
                readonly membership: components["parameters"]["TargetMembership"];
            };
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["MembershipChangeInput"];
            };
        };
        readonly responses: {
            /** @description Committed or identically replayed revision */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["MembershipResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getMembershipHistory: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                readonly membership: components["parameters"]["TargetMembership"];
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Membership revisions newest first */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["MembershipHistoryPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly inviteUser: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["UserInvitationInput"];
            };
        };
        readonly responses: {
            /** @description Committed or identically replayed membership; no credentials */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["MembershipResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly getMfaRecoveryState: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path: {
                /** @description Canonical positive decimal user ID; no leading zeros. */
                readonly user: number;
            };
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Minimal private recovery metadata */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["MfaRecoveryStateResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly authorizeMfaRecovery: {
        readonly parameters: {
            readonly query?: never;
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
                /** @description Current token from GET /session; server sessions are also required before authentication. Same-origin policy applies; not an authorization credential. */
                readonly "X-CSRF-TOKEN": components["parameters"]["Csrf"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody: {
            readonly content: {
                readonly "application/json": components["schemas"]["MfaRecoveryAuthorizationInput"];
            };
        };
        readonly responses: {
            /** @description Committed personal authorization or secret-free replay */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["MfaRecoveryAuthorizationResponse"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
    readonly listSecurityEvents: {
        readonly parameters: {
            readonly query?: {
                /** @description Canonical decimal text only: no zeros prefix, fractions, exponent, empty or array. Other filters rejected. No global count or arbitrary page size. */
                readonly page?: components["parameters"]["Page"];
            };
            readonly header: {
                /** @description Exactly one current membership of this user and server-configured operator. A client cannot select another operator. */
                readonly "X-Apollo-Membership": components["parameters"]["Membership"];
            };
            readonly path?: never;
            readonly cookie?: never;
        };
        readonly requestBody?: never;
        readonly responses: {
            /** @description Bounded private security journal */
            readonly 200: {
                headers: {
                    readonly [name: string]: unknown;
                };
                content: {
                    readonly "application/json": components["schemas"]["SecurityEventPage"];
                };
            };
            readonly default: components["responses"]["Failure"];
        };
    };
}
