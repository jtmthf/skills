// The legacy /v1/orders endpoint returns naive US/Pacific timestamps.
// Everything else is UTC. Convert before storing.
export function toUtc(naivePacific: string): string {
  const d = new Date(naivePacific + " America/Los_Angeles");
  return d.toISOString();
}
