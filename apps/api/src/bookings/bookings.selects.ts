export const BOOKING_EVENT_SUMMARY_SELECT = {
  id: true,
  title: true,
  paymentMode: true,
  slug: true,
  venueName: true,
  county: true,
  startsAt: true,
  endsAt: true,
  coverImageUrl: true,
} as const;

export const BOOKING_TIER_SELECT = {
  id: true,
  name: true,
  priceKes: true,
  isGroupSubgroup: true,
  groupCategory: true,
  occupantsPerUnit: true,
  pricingMode: true,
} as const;

export const ATTENDEE_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
} as const;

export const TICKET_SELECT = {
  id: true,
  bookingId: true,
  ticketIndex: true,
  ticketCode: true,
  qrToken: true,
  guestName: true,
  guestPhone: true,
  status: true,
  issuedAt: true,
  scannedAt: true,
} as const;