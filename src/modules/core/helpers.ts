import { buildOpenApi } from "../../http.ts";
import { forbidden } from "../../http.ts";

export { buildOpenApi };

export function forbiddenIf(cond: boolean, message: string): void {
  if (cond) throw forbidden(message);
}
