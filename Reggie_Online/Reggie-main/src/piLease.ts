import { API_BASE } from "./features/dashboard/constants";

export type Device = { owner: string; mac_address: string };
export const viewDuration = 30 * 60_000;
export const viewKey = "reggie.pi-live.view.v1";
export type View = { account: string; system: string; experiment: string; deadline: number; stopped: boolean; optedIn?: boolean; observedUntil?: number };

export function restoredView(account: string): View | null {
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (navigation ? navigation.type !== "reload" : window.opener) return null;
  try {
    const view = JSON.parse(sessionStorage.getItem(viewKey) || "null");
    return view?.account === account && typeof view.system === "string" && typeof view.experiment === "string"
      && Number.isFinite(view.deadline) && view.deadline <= Date.now() + viewDuration
      && typeof view.stopped === "boolean" ? view : null;
  } catch { return null; }
}

export type Lease = { until: number };
export type Command = "start" | "extend" | "stop";
export type LeaseApi = {
  read: (signal: AbortSignal) => Promise<Lease>;
  command: (duration: number, signal: AbortSignal) => Promise<Lease>;
};
async function readLeaseResponse(response: Response, device: Device, command = false): Promise<Lease> {
  if (!response.ok) throw new Error("Device request failed (" + response.status + ")");
  const body = await response.json();
  if (body.success !== true || body.owner !== device.owner || body.mac_address !== device.mac_address)
    throw new Error("Unexpected device identity");
  const expiry = body.stream?.open_until;
  if (expiry != null && (typeof expiry !== "string" || !/(Z|[+-]00:00)$/i.test(expiry) || !Number.isFinite(Date.parse(expiry))))
    throw new Error("Invalid UTC lease expiry");
  if (command && (expiry == null || typeof body.stream.active !== "boolean" ||
      !Number.isInteger(body.stream.remaining_seconds) || body.stream.remaining_seconds < 0))
    throw new Error("Invalid stream command response");
  return { until: expiry == null ? 0 : Date.parse(expiry) };
}

export function deviceLeaseApi(system: Device): LeaseApi | null {
  const device = { owner: system.owner.trim(), mac_address: system.mac_address.trim().toLowerCase().replace(/[:-]/g, "") };
  if (!device.owner || !/^[a-f0-9]{12}$/.test(device.mac_address)) return null;
  return {
    async read(signal) {
      const url = new URL("/GCP-FS/device", API_BASE);
      url.search = new URLSearchParams({ ...device, full: "true" }).toString();
      return readLeaseResponse(await fetch(url, { signal, cache: "no-store" }), device);
    },
    async command(duration_seconds, signal) {
      const url = new URL("/FS/device/stream", API_BASE);
      const response = await fetch(url, { method: "POST", signal, redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...device, duration_seconds }) });
      return readLeaseResponse(response, device, true);
    },
  };
}
