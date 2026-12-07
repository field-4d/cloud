import { useMemo, useState } from "react";
import { applySensorSnapshot, fetchLastPackageSnapshotRows } from "./api";
import { useSensorPolling } from "./useSensorPolling";
import type { ApiSensorRecord, AppSensor } from "./types";

// null means the whole system. An empty string requests only unassigned sensors.
type ExperimentFilter = string | null;
type SnapshotGroup = Map<string, ApiSensorRecord>;
type SnapshotCache = { scope: string; groups: Map<ExperimentFilter, SnapshotGroup> };

export function sensorSnapshotScope(owner: string, mac: string, filters: ExperimentFilter[]) {
  return JSON.stringify([owner, mac, [...new Set(filters)].sort()]);
}

export function useSensorSnapshots(inventory: AppSensor[], owner: string, mac: string,
  filters: ExperimentFilter[], lastSeen: boolean, onSettled?: (scope: string) => void) {
  const scope = sensorSnapshotScope(owner, mac, filters);
  const [cache, setCache] = useState<SnapshotCache>();
  useSensorPolling(owner && mac && filters.length ? scope : null, lastSeen, async signal => {
    await Promise.all([...new Set(filters)].map(async experiment => {
      try {
        const rows = await fetchLastPackageSnapshotRows(owner, mac, experiment ?? "", experiment === "", signal);
        if (signal.aborted) return;
        const group: SnapshotGroup = new Map(rows.map(row => [String(row.lla ?? row.LLA ?? "").trim().toUpperCase(), row]));
        setCache(prior => {
          const groups = new Map(prior?.scope === scope ? prior.groups : undefined);
          groups.set(experiment, group);
          return { scope, groups };
        });
      } catch (error) {
        if (!signal.aborted) console.warn("Sensor snapshot request failed", error);
      }
    }));
    if (!signal.aborted) onSettled?.(scope);
  });

  return useMemo(() => {
    if (cache?.scope !== scope) return inventory;
    return inventory.map(sensor => {
      if (sensor.owner !== owner || sensor.mac_address !== mac) return sensor;
      const group = cache.groups.get(sensor.experiment ?? "") ?? cache.groups.get(null);
      const row = group?.get(String(sensor.lla ?? sensor.LLA ?? sensor.id).trim().toUpperCase());
      return row ? applySensorSnapshot(sensor, row) : sensor;
    });
  }, [inventory, owner, mac, cache, scope]);
}
