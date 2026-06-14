import { Button } from "@shipyard/ui";

// Web app talks to the API service via VITE_API_URL. In local dev the API
// must be running first (pnpm --filter @shipyard/api dev) or requests 404.
export function App() {
  return <Button label="Ship it" onClick={() => {}} />;
}
