// Whether a draft save should use fetch keepalive. keepalive lets a request finish while the page unloads, but
// browsers refuse keepalive bodies over 64 KB (counted in bytes), so larger drafts go without it.
export const KEEPALIVE_MAX_BYTES = 60_000;

/** `leaving`: pagehide has fired. Safari fires it on refresh while the page still counts as visible. */
export function keepaliveAllowed(body: string, page: { hidden: boolean; leaving: boolean }): boolean {
  return (page.hidden || page.leaving) && new TextEncoder().encode(body).length < KEEPALIVE_MAX_BYTES;
}
