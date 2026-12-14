import { createTicketConfirmations } from "./features/tickets/ticketConfirmations.js";
import { registerTicketRoutes } from "./features/tickets/ticketsRoutes.js";
import express from "express";
import {
  registerPayments,
  registerCustomerPaymentRoutes,
} from "./features/payments/paymentsRoutes.js";
import cors from "cors";
import registerApiRoutes from "../api.js";
import { registerCustomerAuthRoutes } from "./features/customer/customerAuthRoutes.js";
import { registerStaffAuthRoutes } from "./features/staff/staffAuthRoutes.js";

export function createApp({
  pool,
  frontendUrl,
  staff = null,
  customer = null,
  payments = null,
  mediaDirectory = null,
  showcase = null,
  discovery = null,
}) {
  const app = express();
  const boundary = (config) =>
    config?.trustProxyCidrs
      ? "cidrs:" + [...config.trustProxyCidrs].sort().join(",")
      : "hops:" + (config?.trustProxyHops ?? 0);
  if (staff && customer && boundary(staff) !== boundary(customer))
    throw Error(
      "Staff and customer auth must use the same trusted proxy boundary",
    );
  const proxy = staff ?? customer;
  if (proxy?.trustProxyCidrs) app.set("trust proxy", proxy.trustProxyCidrs);
  else if (proxy?.trustProxyHops) app.set("trust proxy", proxy.trustProxyHops);
  const origins = new Set([frontendUrl, staff?.origin].filter(Boolean));
  app.use(
    cors({
      origin: (origin, callback) =>
        callback(null, origins.has(origin) ? origin : false),
      credentials: true,
      exposedHeaders: ["Retry-After"],
    }),
  );
  const confirmations = createTicketConfirmations({
    pool,
    origin: frontendUrl,
    config: customer,
  });
  registerTicketRoutes(app, confirmations, frontendUrl);
  const paymentService = registerPayments(
    app,
    pool,
    payments,
    frontendUrl,
    confirmations,
  );
  app.locals.confirmations = confirmations;
  app.locals.payments = paymentService;
  app.use("/api/customer", express.json({ limit: "4kb" }));
  app.use("/api/staff", express.json({ limit: "4kb" }));
  app.use(express.json());
  const staffAuth = registerStaffAuthRoutes(app, pool, staff);
  const customerAuth = registerCustomerAuthRoutes(app, pool, customer);
  registerCustomerPaymentRoutes(
    app,
    paymentService,
    customerAuth,
    frontendUrl,
    confirmations,
  );
  app.locals.closeStaffAuth = staffAuth.close;
  app.locals.closeAuth = async () => {
    await Promise.all([
      staffAuth.close(),
      customerAuth.close(),
      paymentService?.close(),
      confirmations.close(),
      app.locals.closeShowcase?.(),
      app.locals.closeDiscovery?.(),
    ]);
  };
  registerApiRoutes(app, pool, {
    staffAuth,
    customerAuth,
    mediaDirectory,
    showcase,
    discovery,
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (/^\/api\/(customer|staff|payments|tickets)(\/|$)/.test(req.path))
      res.set("Cache-Control", "no-store");
    const status =
      error.type === "entity.parse.failed"
        ? 400
        : error.type === "entity.too.large"
          ? 413
          : 500;
    res.status(status).json({
      success: false,
      error:
        status === 400
          ? "Invalid JSON request body"
          : status === 413
            ? "Request body too large"
            : "Internal server error",
    });
  });
  return app;
}
