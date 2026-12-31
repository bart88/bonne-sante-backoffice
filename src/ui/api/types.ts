import type { input, output, ZodType } from "zod";
import type { Api } from "../../features/index.ts";

/** A route key: method and path, e.g. "GET /api/orders/{id}". */
export type RouteKey = keyof Api;

/** Response body of a route, from its `response` schema. */
export type Json<K extends RouteKey> = Api[K] extends { response?: infer R } ? output<Extract<R, ZodType>> : never;

/** What a caller must send for one part of a request; `never` when the route declares no schema for it. */
type Input<K extends RouteKey, Part extends "params" | "query" | "body"> =
  Api[K] extends { [k in Part]?: infer S } ? (unknown extends input<Extract<S, ZodType>> ? never : input<Extract<S, ZodType>>) : never;

/** Request body of a route. */
export type Body<K extends RouteKey> = Input<K, "body">;

/** { [Name]: T }, optional when T has no required fields, absent when T is never. */
type Field<Name extends string, T> = [T] extends [never] ? unknown : {} extends T ? { [k in Name]?: T } : { [k in Name]: T };
type Params<K extends RouteKey> = [Input<K, "params"> | Input<K, "query">] extends [never]
  ? never
  : Field<"path", Input<K, "params">> & Field<"query", Input<K, "query">>;

export type Init<K extends RouteKey> = Field<"params", Params<K>> & Field<"body", Body<K>>;
export type PathsOf<M extends string> = RouteKey extends infer K ? (K extends `${M} ${infer P}` ? P : never) : never;
export type KeyOf<M extends string, P extends string> = Extract<`${M} ${P}`, RouteKey>;
