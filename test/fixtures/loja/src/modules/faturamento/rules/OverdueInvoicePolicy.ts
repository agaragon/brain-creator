// Cliente com fatura vencida há mais de 30 dias não pode fazer novos pedidos
export class OverdueInvoicePolicy { isBlocked(daysOverdue: number) { return daysOverdue > 30; } }
