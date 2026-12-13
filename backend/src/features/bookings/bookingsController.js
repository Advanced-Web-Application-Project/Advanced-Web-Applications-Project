import { CustomerAuthError } from "../customer/customerAuthError.js";
import { StaffAuthError } from "../staff/staffAuthError.js";
import { BookingError } from "./bookingsService.js";

export function createBookingsController(service, staffService) {
  function handle(action, status = 200) {
    return async (req, res) => {
      res.set("Cache-Control", "no-store");
      try {
        const data = await action(req);
        res.status(status).json({ success: true, data });
      } catch (error) {
        if (
          error instanceof BookingError ||
          error instanceof StaffAuthError ||
          error instanceof CustomerAuthError
        )
          return res.status(error.status).json({
            success: false,
            code: error.code,
            error: error.message,
            ...(error.details ? { details: error.details } : {}),
          });
        if (["23505", "40P01", "55P03", "40001"].includes(error.code))
          return res.status(409).json({
            success: false,
            code: "ALLOCATION_CONFLICT",
            error:
              "Availability changed or the request conflicted. Refresh and retry.",
          });
        console.error("Booking request failed");
        res.status(500).json({
          success: false,
          code: "BOOKING_FAILED",
          error: "The booking request could not be completed. Please retry.",
        });
      }
    };
  }
  return {
    bookingsList: handle((req) =>
      service.listCustomerBookings(req.query, req.customerActor),
    ),
    bookingRead: handle((req) =>
      service.readCustomerBooking(req.params.id, req.customerActor),
    ),
    purchaseQuote: handle((req) =>
      service.quoteCustomerPurchase(req.body, req.customerActor),
    ),
    purchaseCreate: handle(
      (req) =>
        service.createCustomerPurchase(
          req.body,
          req.get("Idempotency-Key"),
          req.customerActor,
        ),
      201,
    ),
    purchaseRead: handle((req) =>
      service.readCustomerPurchase(req.params.id, req.customerActor),
    ),
    purchaseRelease: handle((req) =>
      service.releaseCustomerPurchase(req.params.id, req.customerActor),
    ),
    customerQuote: handle((req) =>
      service.quoteCustomerReservation(req.body, req.customerActor),
    ),
    customerReserve: handle(
      (req) =>
        service.createCustomerReservation(
          req.body,
          req.get("Idempotency-Key"),
          req.customerActor,
        ),
      201,
    ),
    customerList: handle((req) =>
      service.listCustomerReservations(req.query, req.customerActor),
    ),
    customerReceipt: handle((req) =>
      service.readCustomerReservation(req.params.id, req.customerActor),
    ),
    staffQuote: handle((req) =>
      service.quoteStaffReservation(req.body, req.staffActor),
    ),
    staffReserve: handle(
      (req) =>
        service.createStaffReservation(
          req.body,
          req.get("Idempotency-Key"),
          req.staffActor,
        ),
      201,
    ),
    staffList: handle((req) =>
      staffService.read(
        req.params.screeningId,
        undefined,
        req.query,
        req.staffActor,
      ),
    ),
    staffDetail: handle((req) =>
      staffService.read(
        req.params.screeningId,
        req.params.bookingId,
        req.query,
        req.staffActor,
      ),
    ),
    list: handle((req) => service.listBookings(req.query, req.staffActor)),
    quote: handle((req) => service.quote(req.body)),
    guestReceipt: handle((req) =>
      service.readGuestHold(req.params.id, req.get("Authorization")),
    ),
    create: handle(
      (req) => service.createHold(req.body, req.get("Idempotency-Key")),
      201,
    ),
    release: handle((req) =>
      service.releaseHold(req.params.id, req.get("Authorization")),
    ),
  };
}
