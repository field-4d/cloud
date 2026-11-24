export type LlaPingIdentificationStatus = "waiting" | "wrong" | "matched";

export type LlaPingIdentificationSession = {
  rowIndex: number;
  availableLlas: string[];
  owner: string;
  macAddress: string;
  armedAt: number;
  status: LlaPingIdentificationStatus;
  lastPingLla: string;
};

export type LlaPingEvent = {
  lla: string;
  owner: string;
  macAddress: string;
  receivedAt: number;
};

export type LlaPingIdentificationResult = "ignored" | "mismatch" | "match";

function normalizeIdentifier(value: unknown) {
  return String(value ?? "").trim().toUpperCase();
}

export function evaluateLlaIdentificationPing(
  session: LlaPingIdentificationSession,
  event: LlaPingEvent
): LlaPingIdentificationResult {
  if (session.status === "matched" || event.receivedAt < session.armedAt) {
    return "ignored";
  }

  const sessionOwner = normalizeIdentifier(session.owner);
  const eventOwner = normalizeIdentifier(event.owner);
  if (eventOwner && eventOwner !== sessionOwner) {
    return "ignored";
  }

  const sessionMacAddress = normalizeIdentifier(session.macAddress);
  const eventMacAddress = normalizeIdentifier(event.macAddress);
  if (eventMacAddress && eventMacAddress !== sessionMacAddress) {
    return "ignored";
  }

  const pingLla = normalizeIdentifier(event.lla);
  const availableLlas = new Set(
    session.availableLlas.map(normalizeIdentifier).filter(Boolean)
  );
  if (availableLlas.size === 0 || !pingLla) {
    return "ignored";
  }

  return availableLlas.has(pingLla) ? "match" : "mismatch";
}
