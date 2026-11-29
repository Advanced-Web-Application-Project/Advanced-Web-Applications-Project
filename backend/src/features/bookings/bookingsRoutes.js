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
  app.get("/api/bookings", ...staffAuth.requireSession, controller.list);
  app.post("/api/bookings/quote", controller.quote);
  app.post("/api/bookings", controller.create);
  app.delete("/api/bookings/:id", controller.release);
}
