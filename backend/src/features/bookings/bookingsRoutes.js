import { createStaffBookingsService } from "./staffBookingsService.js";
import { createBookingsRepository } from "./bookingsRepository.js";
import { createBookingsService } from "./bookingsService.js";
import { createBookingsController } from "./bookingsController.js";

export function registerBookingRoutes(app, pool, staffAuth, customerAuth) {
  const controller = createBookingsController(
    createBookingsService(createBookingsRepository(pool)),
    createStaffBookingsService(createBookingsRepository(pool)),
  );
  app.get(
    "/api/staff/screenings/:screeningId/bookings",
    ...staffAuth.requireSession,
    controller.staffList,
  );
  app.get(
    "/api/staff/screenings/:screeningId/bookings/:bookingId",
    ...staffAuth.requireSession,
    controller.staffDetail,
  );
  app.post(
    "/api/staff/reservations/quote",
    ...staffAuth.requireSession,
    staffAuth.requireCsrf,
    controller.staffQuote,
  );
  app.post(
    "/api/staff/reservations",
    ...staffAuth.requireSession,
    staffAuth.requireCsrf,
    controller.staffReserve,
  );
  app.post(
    "/api/customer/reservations/quote",
    ...customerAuth.requireSession,
    customerAuth.requireCsrf,
    controller.customerQuote,
  );
  app.post(
    "/api/customer/reservations",
    ...customerAuth.requireSession,
    customerAuth.requireCsrf,
    controller.customerReserve,
  );
  app.get(
    "/api/customer/reservations",
    ...customerAuth.requireSession,
    controller.customerList,
  );
  app.get(
    "/api/customer/reservations/:id",
    ...customerAuth.requireSession,
    controller.customerReceipt,
  );
  app.post(
    "/api/customer/purchases/quote",
    ...customerAuth.requireSession,
    customerAuth.requireCsrf,
    controller.purchaseQuote,
  );
  app.post(
    "/api/customer/purchases",
    ...customerAuth.requireSession,
    customerAuth.requireCsrf,
    controller.purchaseCreate,
  );
  app.get(
    "/api/customer/purchases/:id",
    ...customerAuth.requireSession,
    controller.purchaseRead,
  );
  app.delete(
    "/api/customer/purchases/:id",
    ...customerAuth.requireSession,
    customerAuth.requireCsrf,
    controller.purchaseRelease,
  );
  app.get(
    "/api/customer/bookings",
    ...customerAuth.requireSession,
    controller.bookingsList,
  );
  app.get(
    "/api/customer/bookings/:id",
    ...customerAuth.requireSession,
    controller.bookingRead,
  );
  app.get("/api/bookings", ...staffAuth.requireSession, controller.list);
  app.post("/api/bookings/quote", controller.quote);
  app.post("/api/bookings", controller.create);
  app.get("/api/bookings/:id", controller.guestReceipt);
  app.delete("/api/bookings/:id", controller.release);
}
