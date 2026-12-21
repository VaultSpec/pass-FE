/**
 * Starting a Business trial: pass.vaultspec.me/start, from the website's buttons. The address stays #/start while
 * someone makes an account, saves its recovery key and names the organisation; then the admin panel takes over.
 */
export const TRIAL_ROUTE = 'start'
export const isStartingTrial = (hash = location.hash) => hash.replace(/^#\/?/, '') === TRIAL_ROUTE
