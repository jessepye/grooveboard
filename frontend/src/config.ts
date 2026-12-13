// Where the services are. The deploy sets these from the stack (infra/deploy.sh):
//   VITE_WS_URL             wss://ws.grooveboard.online, the realtime service
//   VITE_API_URL            https://api.grooveboard.online, the accounts API
//   VITE_COGNITO_URL        Cognito's API, where people sign in
//   VITE_COGNITO_CLIENT_ID  the website's sign-in client (not a secret)
//   VITE_COGNITO_DOMAIN     https://auth.grooveboard.online, Cognito's sign-in addresses
//                           for "Continue with Google"; "off" when Google isn't set up
// Locally they are all the dev server on port 3001 (npm run dev at the repo root starts
// it with the frontend), which stands in for Cognito too.

const local = `${location.protocol}//${location.hostname}:3001`

export const WS_URL: string =
  import.meta.env.VITE_WS_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:3001`

export const API_URL: string = import.meta.env.VITE_API_URL || `${local}/api`

export const COGNITO_URL: string = import.meta.env.VITE_COGNITO_URL || `${local}/cognito/`

export const COGNITO_CLIENT_ID: string = import.meta.env.VITE_COGNITO_CLIENT_ID || 'local'

/** Where "Continue with Google" starts (locally, a pretend Google); null: no Google button. */
export const COGNITO_DOMAIN: string | null =
  import.meta.env.VITE_COGNITO_DOMAIN === 'off' ? null : import.meta.env.VITE_COGNITO_DOMAIN || `${local}/cognito`
