/** CX event producers use both legacy "CX Inbox" labels and newer "cx-publishing" keys. */
export const CX_NOTIFICATION_SQL = "(n.tool ~* '^cx([ ._-]|$)' OR COALESCE(n.link,'') ~ '^/cx([/?#]|$)')";
export const cxNotificationLink = (link: string | null) => link && /^\/cx(?:[/?#]|$)/.test(link) ? link : null;
