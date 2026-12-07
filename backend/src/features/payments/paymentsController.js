import { CustomerAuthError } from "../customer/customerAuthError.js";
import { BookingError } from "../bookings/bookingsService.js";
import { PaymentError, paymentIdValid } from "./paymentsService.js";

export function createPaymentsController({
  service,
  provider,
  webhookSecret,
  frontendUrl,
  confirmations,
}) {
  const unavailable = (res) =>
    res.status(503).json({
      success: false,
      code: "PAYMENTS_UNAVAILABLE",
      error:
        "Payments are not available right now. Your hold keeps its original deadline.",
    });
  const handle = (run) => async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!service) return unavailable(res);
    try {
      res.json({ success: true, data: await run(req, res) });
    } catch (error) {
      if (
        error instanceof PaymentError ||
        error instanceof BookingError ||
        error instanceof CustomerAuthError
      )
        return res
          .status(error.status)
          .json({ success: false, code: error.code, error: error.message });
      res.status(503).json({
        success: false,
        code: "PAYMENT_UNCERTAIN",
        error:
          "We could not confirm the payment request. Retry to recover the same checkout.",
      });
    }
  };
  function requireOrigin(req) {
    if (req.get("Origin") !== frontendUrl)
      throw new PaymentError(
        403,
        "ORIGIN_REJECTED",
        "Payment requests must come from RIO",
      );
  }
  function receiptToken(req) {
    if (!paymentIdValid(req.params.id))
      throw new PaymentError(404, "PAYMENT_NOT_FOUND", "Payment not found");
    const cookie = (req.get("Cookie") ?? "")
      .split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith(`rio_payment_${req.params.id}=`));
    return cookie?.split("=")[1];
  }
  async function delivery(receipt) {
    return {
      ...receipt,
      confirmation:
        receipt.state === "paid"
          ? await confirmations?.status(receipt.id)
          : undefined,
    };
  }
  async function send(receipt) {
    if (receipt.state !== "paid")
      throw new PaymentError(
        409,
        "TICKET_NOT_PAID",
        "Only a confirmed paid booking has a ticket confirmation.",
      );
    return confirmations.request(receipt.id);
  }
  return {
    sendConfirmation: handle(async (req) => {
      requireOrigin(req);
      return send(await service.receipt(req.params.id, receiptToken(req)));
    }),
    customerSendConfirmation: handle(async (req) =>
      send(await service.customerReceipt(req.params.id, req.customerActor)),
    ),
    customerStart: handle((req) => {
      if (
        !req.body ||
        Array.isArray(req.body) ||
        Object.keys(req.body).length !== 1 ||
        !Number.isInteger(req.body.bookingId)
      )
        throw new PaymentError(
          400,
          "INVALID_PAYMENT",
          "Supply the booking reference only",
        );
      return service.startCustomer(req.body.bookingId, req.customerActor);
    }),
    customerReceipt: handle(async (req) =>
      delivery(await service.customerReceipt(req.params.id, req.customerActor)),
    ),
    customerResume: handle((req) =>
      service.resumeCustomer(req.params.id, req.customerActor),
    ),
    configuration: (_req, res) =>
      res
        .set("Cache-Control", "no-store")
        .json({ success: true, data: { enabled: Boolean(service) } }),
    async webhook(req, res) {
      res.set("Cache-Control", "no-store");
      if (!service) return unavailable(res);
      let event;
      try {
        event = provider.webhooks.constructEvent(
          req.body,
          req.get("Stripe-Signature"),
          webhookSecret,
        );
      } catch {
        return res
          .status(400)
          .json({ success: false, error: "Invalid payment signature" });
      }
      try {
        await service.webhook(event);
        res.json({ received: true });
      } catch (error) {
        res.status(error instanceof PaymentError ? error.status : 503).json({
          success: false,
          error: "Payment event could not be processed",
        });
      }
    },
    start: handle(async (req, res) => {
      requireOrigin(req);
      if (
        !req.body ||
        Array.isArray(req.body) ||
        Object.keys(req.body).length !== 1 ||
        !Number.isInteger(req.body.bookingId)
      )
        throw new PaymentError(
          400,
          "INVALID_PAYMENT",
          "Supply the booking reference only",
        );
      const authorization = req.get("Authorization"),
        result = await service.start(req.body.bookingId, authorization);
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(
        authorization ?? "",
      )?.[1];
      res.cookie(`rio_payment_${result.id}`, token, {
        httpOnly: true,
        secure: frontendUrl.startsWith("https:"),
        sameSite: "lax",
        path: `/api/payments/guest/${result.id}`,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      return result;
    }),
    resume: handle(async (req) => {
      requireOrigin(req);
      return service.resume(req.params.id, receiptToken(req));
    }),
    receipt: handle(async (req) =>
      delivery(await service.receipt(req.params.id, receiptToken(req))),
    ),
  };
}
