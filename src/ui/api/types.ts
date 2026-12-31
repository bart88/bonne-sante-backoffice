import type { components, paths } from "./schema";

/** Response body of a GET/POST/... operation, derived from the generated OpenAPI types. */
export type Json<P extends keyof paths, M extends keyof paths[P], S extends number = 200> =
  paths[P][M] extends { responses: infer R }
    ? S extends keyof R
      ? R[S] extends { content: { "application/json": infer B } } ? B : never
      : never
    : never;

/** Request body of an operation. */
export type Body<P extends keyof paths, M extends keyof paths[P]> =
  paths[P][M] extends { requestBody: { content: { "application/json": infer B } } } ? B : never;

export type { components, paths };
