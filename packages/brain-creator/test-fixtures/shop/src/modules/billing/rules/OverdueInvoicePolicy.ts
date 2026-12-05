// Customers with an invoice overdue by more than 30 days cannot place new orders
export class OverdueInvoicePolicy { isBlocked(daysOverdue: number) { return daysOverdue > 30; } }
