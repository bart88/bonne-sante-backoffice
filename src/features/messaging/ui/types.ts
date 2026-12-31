import type { Body, Json } from "../../../ui/api/types";

export type ConversationItem = Json<"/api/conversations", "get">["conversations"][number];
export type ConversationDetail = Json<"/api/conversations/{id}", "get">;
export type Conversation = ConversationDetail["conversation"];
export type ChatMessage = ConversationDetail["messages"][number];
export type CatalogProducts = Json<"/api/catalog", "get">["products"];
export type CustomerDetail = Json<"/api/customers/{id}", "get">;
export type CustomerOrder = CustomerDetail["orders"][number];
export type CreatedOrder = Json<"/api/conversations/{id}/create-order", "post", 201>;
export type CreateOrderBody = Body<"/api/conversations/{id}/create-order", "post">;

/** What the customer pickers need; both suggestions and search results satisfy it. */
export interface CustomerChoice {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
}
