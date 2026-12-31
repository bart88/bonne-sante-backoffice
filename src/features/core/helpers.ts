import { forbidden } from "../../http.ts";

export function forbiddenIf(cond: boolean, message: string): void {
  if (cond) throw forbidden(message);
}
