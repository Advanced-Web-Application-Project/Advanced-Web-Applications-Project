export function reservationQuote(context, body) {
  const s = context.screening;
  const tickets = body.seatId.map((i) => {
    const p = context.places.find((p) => p.id === i.seatId);
    return {
      seatId: i.seatId,
      category: i.category,
      displayLabel: p.display_label,
      isWheelchair: p.is_wheelchair,
      amountCharged: i.category === "child" ? 600 : 1200,
    };
  });
  return {
    screeningId: s.id,
    screenId: s.screen_id,
    filmId: s.film_id,
    filmTitle: s.film_title,
    cityId: s.city_id,
    cityName: s.city_name,
    screeningTime: s.screening_time,
    expiresAt: new Date(Date.parse(s.screening_time) - 7200000).toISOString(),
    asOf: "2030-01-15T10:00:00Z",
    currency: "EUR",
    totalCents: tickets.reduce((n, t) => n + t.amountCharged, 0),
    quoteFingerprint: "b".repeat(64),
    tickets,
  };
}
export function reservationResult(q, userId = 1) {
  return {
    ...q,
    bookingId: 77,
    createdAt: q.asOf,
    status: "reserved",
    paymentStatus: "unpaid",
    createdBy: { staffUserId: userId, role: "administrator", cityId: null },
  };
}
