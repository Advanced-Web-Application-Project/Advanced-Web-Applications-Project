import express from "express";
import { PaymentError } from "../payments/paymentsService.js";
export function registerTicketRoutes(app, service, origin) {
  app.use("/api/tickets", (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    next();
  });
  const handle = (run) => async (req, res) => {
    try {
      res.json({ success: true, data: await run(req, res) });
    } catch (e) {
      res.status(e instanceof PaymentError ? e.status : 503).json({
        success: false,
        error:
          e instanceof PaymentError
            ? e.message
            : "The private receipt could not be checked. Please try again.",
      });
    }
  };
  app.post(
    "/api/tickets/open",
    express.json({ limit: "1kb" }),
    handle(async (req, res) => {
      if (req.get("Origin") !== origin)
        throw new PaymentError(
          403,
          "ORIGIN_REJECTED",
          "Open receipts through RIO.",
        );
      const match =
        typeof req.body?.token === "string" &&
        /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(req.body.token);
      if (!match || Object.keys(req.body).length !== 1)
        throw new PaymentError(
          404,
          "TICKET_NOT_FOUND",
          "This private receipt is unavailable or has expired.",
        );
      const [, id, token] = match;
      await service.read(id, token);
      res.cookie(`rio_receipt_${id}`, token, {
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "lax",
        path: `/api/tickets/${id}`,
        maxAge: 24 * 60 * 60 * 1000,
      });
      return { id };
    }),
  );
  app.get(
    "/api/tickets/:id",
    handle((req) => {
      const cookie = (req.get("Cookie") ?? "")
        .split(";")
        .map((v) => v.trim())
        .find((v) => v.startsWith(`rio_receipt_${req.params.id}=`));
      return service.read(req.params.id, cookie?.split("=")[1]);
    }),
  );
}
