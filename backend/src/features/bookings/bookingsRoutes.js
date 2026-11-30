import { createStaffBookingsService } from "./staffBookingsService.js";
import { createBookingsRepository } from "./bookingsRepository.js";
import { createBookingsService } from "./bookingsService.js";
import { createBookingsController } from "./bookingsController.js";

export function registerBookingRoutes(app, pool, staffAuth) {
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
  app.get("/api/bookings", ...staffAuth.requireSession, controller.list);
  app.post("/api/bookings/quote", controller.quote);
  app.post("/api/bookings", controller.create);
  app.delete("/api/bookings/:id", controller.release);
}
