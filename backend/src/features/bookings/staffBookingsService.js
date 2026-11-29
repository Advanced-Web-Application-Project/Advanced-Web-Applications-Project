import { requireStaffPermission } from "../staff/staffAccess.js";
import { BookingError } from "./bookingsService.js";
const id = (value) => {
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value) ||
    Number(value) < 1 ||
    Number(value) > 2147483647
  )
    throw new BookingError(
      400,
      "INVALID_BOOKING_FILTER",
      "Use a valid screening or booking reference.",
    );
  return Number(value);
};
export function createStaffBookingsService(repository) {
  return {
    async read(screening, booking, query, actor) {
      requireStaffPermission(actor, "bookings:read");
      const screeningId = id(screening),
        bookingId = booking === undefined ? null : id(booking);
      if (
        Object.keys(query).some((key) => key !== "after" || bookingId !== null)
      )
        throw new BookingError(
          400,
          "INVALID_BOOKING_FILTER",
          "Unsupported booking filter.",
        );
      const after = query.after === undefined ? null : id(query.after);
      const data = await repository.readStaffBookings(
        screeningId,
        actor.role === "cashier" ? actor.cityId : null,
        bookingId,
        after,
      );
      if (!data || (bookingId !== null && data.bookings.length !== 1))
        throw new BookingError(
          404,
          "BOOKING_NOT_FOUND",
          "Screening or booking not found.",
        );
      return data;
    },
  };
}
