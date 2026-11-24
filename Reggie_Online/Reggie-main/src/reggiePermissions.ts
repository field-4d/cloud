import type { User } from "firebase/auth";

export type Grant = {
  email: string;
  owner: string;
  mac_address: string;
  experiment: string;
  role: string;
  device_name?: string | null;
  description?: string | null;
  valid_from?: string | null;
  valid_until?: string | null;
};

export function grantsSystemManagement(grant: Grant) {
  return grant.experiment === "*" && ["admin", "system_admin"].includes(grant.role.trim().toLowerCase());
}

export function isCurrent(grant: Grant, now: number) {
  return (
    (!grant.valid_from || Date.parse(grant.valid_from) <= now) &&
    (!grant.valid_until || Date.parse(grant.valid_until) > now)
  );
}

export function systemLabel(grant: Grant) {
  const name =
    grant.device_name?.trim() || grant.description?.trim() || grant.mac_address;
  const suffix = "(" + grant.mac_address.toLowerCase() + ")";
  return name.toLowerCase().endsWith(suffix)
    ? name.slice(0, -suffix.length).trim() || grant.mac_address
    : name;
}

export async function fetchGrants(
  user: User,
  signal: AbortSignal,
): Promise<Grant[]> {
  const base = import.meta.env.VITE_FIELD4D_PERMISSIONS_BASE;
  if (!base || !user.email)
    throw new Error("Field4D permissions service or Google email is missing.");
  const url = new URL("/api/permissions", base);
  url.searchParams.set("email", user.email);
  const token = await user.getIdToken();
  const res = await fetch(url, {
    signal,
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
  });
  if (!res.ok)
    throw new Error("Field4D permissions request failed (" + res.status + ").");
  const data = await res.json();
  if (!data.success || !Array.isArray(data.permissions))
    throw new Error("Unexpected Field4D permissions response.");
  return data.permissions.filter(
    (r: Grant) =>
      r?.email?.trim().toLowerCase() === user.email?.toLowerCase() &&
      typeof r.owner === "string" &&
      r.owner.trim() &&
      typeof r.mac_address === "string" &&
      r.mac_address.trim() &&
      typeof r.experiment === "string" &&
      r.experiment.trim(),
  );
}
