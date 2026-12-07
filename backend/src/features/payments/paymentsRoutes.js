import express from "express";
import Stripe from "stripe";
import { createPaymentsController } from "./paymentsController.js";
import { createPaymentsRepository } from "./paymentsRepository.js";
import { createPaymentsService } from "./paymentsService.js";
import { createBookingsService } from "../bookings/bookingsService.js";
import { createBookingsRepository } from "../bookings/bookingsRepository.js";

export function registerPayments(
  app,
  pool,
  config,
  frontendUrl,
  confirmations,
) {
  const provider = config
    ? (config.client ??
      new Stripe(config.secretKey, {
        apiVersion: "2026-11-18.endive",
        maxNetworkRetries: 2,
        timeout: 10000,
      }))
    : null;
  const service = config
    ? createPaymentsService({
        repository: createPaymentsRepository(pool),
        bookings: createBookingsService(createBookingsRepository(pool)),
        stripe: provider,
        frontendUrl,
        confirmations,
      })
    : null;
  const controller = createPaymentsController({
    service,
    provider,
    webhookSecret: config?.webhookSecret,
    confirmations,
    frontendUrl,
  });
  app.get("/api/payments/config", controller.configuration);
  app.post(
    "/api/payments/stripe/webhook",
    express.raw({ type: "application/json", limit: "256kb" }),
    controller.webhook,
  );
  app.post(
    "/api/payments/guest",
    express.json({ limit: "1kb" }),
    controller.start,
  );
  app.post("/api/payments/guest/:id/resume", controller.resume);
  app.post("/api/payments/guest/:id/confirmation", controller.sendConfirmation);
  app.get("/api/payments/guest/:id", controller.receipt);
  return service;
}

export function registerCustomerPaymentRoutes(
  app,
  service,
  customerAuth,
  frontendUrl,
  confirmations,
) {
  const controller = createPaymentsController({
    service,
    frontendUrl,
    confirmations,
  });
  app.post(
    "/api/customer/payments",
    ...customerAuth.requireSession,
    customerAuth.requireCsrf,
    controller.customerStart,
  );
  app.post(
    "/api/customer/payments/:id/confirmation",
    ...customerAuth.requireSession,
    customerAuth.requireCsrf,
    controller.customerSendConfirmation,
  );
  app.get(
    "/api/customer/payments/:id",
    ...customerAuth.requireSession,
    controller.customerReceipt,
  );
  app.post(
    "/api/customer/payments/:id/resume",
    ...customerAuth.requireSession,
    customerAuth.requireCsrf,
    controller.customerResume,
  );
}
