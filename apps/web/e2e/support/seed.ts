/**
 * Selam is the only customer the browser suite knows.
 * Her PIN is four digits; anything else is a wrong-PIN retry.
 */

export const SEEDED_USER = {
  id: "00000000-0000-4000-8000-000000000035",
  phone: "+251911000035",
  password: "ledger-twice",
  pin: "1357",
  displayName: "Selam Bekele",
  handle: "selam",
} as const;

export const RECIPIENT = {
  id: "00000000-0000-4000-8000-000000000077",
  phone: "+251922000077",
  displayName: "Abebe Tadesse",
  handle: "abebe",
  phoneMasked: "+2519•••0077",
} as const;

/** Oldest seeded row. It sits on page two, so infinite scroll has to earn it. */
export const PAGE_TWO_NAME = "Hirut Desta";

export const WALLET_ID = "00000000-0000-4000-8000-0000000000a1";
export const DESTINATION_ID = "00000000-0000-4000-8000-0000000000d1";

/** ETB 2,500.00 — enough for the send and cash-out journeys. */
export const OPENING_BALANCE_MINOR = 250_000;

/** Flat p2p fee the preview always quotes. */
export const TRANSFER_FEE_MINOR = 100;

export const ACCESS_TOKEN = "e2e-access-selam";
export const REFRESH_COOKIE = "twofold_refresh";
export const REFRESH_VALUE = "seeded-selam";

export const HISTORY_COUNT = 30;
export const HISTORY_PAGE_SIZE = 25;

/** Newest seeded transfer. Direct receipt URL for the axe pass. */
export const SEEDED_RECEIPT_REF = "TF000030";
