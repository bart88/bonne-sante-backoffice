import type { Config } from "../config.ts";
import type { Providers } from "./types.ts";
import { StubPayments } from "./stub-payments.ts";
import { StubMessenger } from "./stub-messenger.ts";

export function createProviders(config: Config): Providers {
  // Only stub adapters exist. A real Stripe/Meta adapter would be chosen here from config.
  return {
    payments: new StubPayments(config.stripeWebhookSecret),
    messenger: new StubMessenger(config.metaAppSecret, config.metaVerifyToken),
  };
}
