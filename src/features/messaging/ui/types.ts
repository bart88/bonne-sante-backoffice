import type { Body, Json } from "../../../ui/api/types";

export type ConversationItem = Json<"GET /api/conversations">["conversations"][number];
export type ConversationDetail = Json<"GET /api/conversations/{id}">;
export type Conversation = ConversationDetail["conversation"];
export type ChatMessage = ConversationDetail["messages"][number];
export type CatalogProducts = Json<"GET /api/catalog">["products"];
export type CustomerDetail = Json<"GET /api/customers/{id}">;
export type CustomerOrder = CustomerDetail["orders"][number];
export type CreatedOrder = Json<"POST /api/conversations/{id}/create-order">;
export type CreateOrderBody = Body<"POST /api/conversations/{id}/create-order">;

/** What the customer pickers need; both suggestions and search results satisfy it. */
export interface CustomerChoice {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
}
