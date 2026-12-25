import { Hono, type Context } from "hono";
import { db } from "@lictory/core/db";
import {
  serveModels,
  type GatewayOperation,
} from "@lictory/core/gateway/serve";

// What coding tools on machines call for their models
// (docs/internals/models-and-money.md). The gateway reads the body
// itself, up to its own limit, and answers in the providers' error shape.
export function modelGatewayRoutes() {
  const app = new Hono();
  const serve = (operation: GatewayOperation) => (c: Context) =>
    serveModels(db, c.req.raw, operation);
  app.post("/api/machine/model/v1/messages", serve("anthropic-messages"));
  app.post(
    "/api/machine/model/v1/messages/count_tokens",
    serve("count_tokens"),
  );
  app.post("/api/machine/model/v1/responses", serve("openai-responses"));
  app.post("/api/machine/model/v1/chat/completions", serve("openai-chat"));
  app.get("/api/machine/model/v1/models", serve("models"));
  app.all("/api/machine/model/*", serve(null));
  return app;
}
