// Cognito configuration for Primo Maps Admin. The pool, app id, sign-in page
// and return address come from this copy's settings (environment.js, #284).
import { environment } from './environment.js?v=2';

export const authConfig = {
  userPoolId: environment.userPoolId,
  clientId: environment.clientId,
  hostedUiDomain: environment.hostedUiDomain,

  // Return address after sign-in, for this copy (localhost included).
  get redirectUri() {
    return environment.redirectUri;
  },

  // OAuth scopes
  scopes: ['openid', 'email', 'profile'],

  // Token refresh buffer (refresh 5 minutes before expiry)
  tokenRefreshBuffer: 5 * 60 * 1000, // 5 minutes in ms

  // Session storage keys
  storageKeys: {
    accessToken: 'primo_maps_access_token',
    idToken: 'primo_maps_id_token',
    refreshToken: 'primo_maps_refresh_token',
    tokenExpiry: 'primo_maps_token_expiry',
    user: 'primo_maps_user'
  }
};

export default authConfig;
