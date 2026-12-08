// Where the realtime service is. The deploy sets VITE_WS_URL (wss://ws.grooveboard.online);
// locally it is the dev server on port 3001 (npm run dev at the repo root starts both).
export const WS_URL: string =
  import.meta.env.VITE_WS_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:3001`
