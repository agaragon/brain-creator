export enum OrderStatus { Draft = "draft", Placed = "placed", Cancelled = "cancelled", Invoiced = "invoiced" }
export class Order {
  status: OrderStatus = OrderStatus.Draft;
  cancel() {
    if (this.status === OrderStatus.Invoiced) throw new Error("Pedido faturado não pode ser cancelado");
    this.status = OrderStatus.Cancelled;
  }
}
export class OrderItem { quantity = 1; }
