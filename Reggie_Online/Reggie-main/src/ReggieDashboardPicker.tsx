import type { View } from "./piLease";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { fetchExperiments } from "./features/dashboard/api";
import type { Experiment } from "./features/dashboard/types";
import { grantsSystemManagement, isCurrent, type Grant } from "./reggiePermissions";

type SystemChoice = {
  key: string;
  owner: string;
  mac_address: string;
  label: string;
  grants: Grant[];
  canManage: boolean;
};
export type DashboardSelection = { system: SystemChoice; experiments: Experiment[]; experiment: Experiment | null };
type Metadata = { status: "loading" | "ready" | "error"; rows: Experiment[]; error?: string };
type Filters = { owner: string; system: string; experiment: string };
const systemIdentity = (owner: string, mac: string) => JSON.stringify([owner, mac]);
export const experimentIdentity = (row: Experiment) => JSON.stringify([row.owner, row.mac_address, row.id, row.name]);

// Identifiers remain in option values and request parameters, never display text.
function readableText(value: string, identifiers: string[]) {
  let text = value;
  for (const id of identifiers.filter(Boolean)) {
    text = text.replace(new RegExp(id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "");
  }
  return text.replace(/\b(?:[a-f\d]{2}[:-]){5}[a-f\d]{2}\b|\b[a-f\d]{12}(?:[a-f\d]{4})?\b/gi, "")
    .replace(/\(\s*\)|\[\s*\]/g, "").replace(/^[\s,;:\-–—]+|[\s,;:\-–—]+$/g, "").replace(/\s+/g, " ").trim();
}

export default function ReggieDashboardPicker({ grants, email, onOpen, entryAccount, resume }: {
  entryAccount?: ReactNode;
  grants: Grant[];
  email: string;
  onOpen: (selection: DashboardSelection, restoring?: boolean) => void;
  resume?: View | null;
}) {
  const systems = useMemo(() => {
    const grouped = new Map<string, Grant[]>();
    for (const grant of grants) {
      if (grant.email.trim().toLowerCase() !== email.trim().toLowerCase() || !isCurrent(grant, Date.now())) continue;
      const key = systemIdentity(grant.owner, grant.mac_address);
      grouped.set(key, [...(grouped.get(key) || []), grant]);
    }
    const identifiers = [...grouped.values()].map(rows => rows[0].mac_address);
    const choices = [...grouped].map(([key, rows]): SystemChoice => ({
      key, owner: rows[0].owner, mac_address: rows[0].mac_address,
      label: rows.flatMap(row => [row.device_name || "", row.description || ""])
        .map(name => readableText(name, identifiers)).find(Boolean) || "Unnamed system",
      grants: rows,
      canManage: rows.some(grantsSystemManagement),
    })).sort((a, b) => a.label.localeCompare(b.label) || a.owner.localeCompare(b.owner) || a.mac_address.localeCompare(b.mac_address));
    return choices.map(system => {
      const duplicates = choices.filter(other => other.label.toLowerCase() === system.label.toLowerCase());
      if (duplicates.length === 1) return system;
      const sameOwner = duplicates.filter(other => other.owner === system.owner);
      const qualifier = readableText(system.owner, identifiers) || "Owner";
      const suffix = sameOwner.length > 1 ? `${qualifier}, system ${sameOwner.findIndex(other => other.key === system.key) + 1}` : qualifier;
      return { ...system, label: `${system.label} (${suffix})` };
    });
  }, [grants, email]);
  const owners = [...new Set(systems.map(system => system.owner))].sort();
  const [filters, setFilters] = useState<Filters>({ owner: "", system: resume?.system ?? "", experiment: resume?.experiment ?? "" });
  const [metadata, setMetadata] = useState<Record<string, Metadata>>({});
  const [attempt, setAttempt] = useState(0);
  const identifiers = systems.map(system => system.mac_address);
  const owner = owners.length === 1 ? owners[0] : owners.includes(filters.owner) ? filters.owner : "";
  const ownerSystems = systems.filter(system => !owner || system.owner === owner);
  const selectedSystem = ownerSystems.find(system => system.key === filters.system)
    || (ownerSystems.length === 1 ? ownerSystems[0] : undefined);
  const selectedKey = selectedSystem?.key;

  useEffect(() => {
    if (!selectedKey) return;
    let active = true;
    const system = systems.find(row => row.key === selectedKey)!;
    setMetadata(previous => ({ ...previous, [system.key]: { status: "loading", rows: [] } }));
    // Only load experiment metadata after a specific permitted system is known.
    void fetchExperiments(system.owner, system.mac_address).then(rows => {
      if (active) setMetadata(previous => ({ ...previous, [system.key]: { status: "ready", rows } }));
    }).catch(error => {
      if (active) setMetadata(previous => ({ ...previous, [system.key]: {
        status: "error", rows: [], error: error instanceof Error ? error.message : "Metadata request failed.",
      } }));
    });
    return () => { active = false; };
  }, [selectedKey, systems, attempt]);

  const visibleSystems = selectedSystem ? [selectedSystem] : [];
  const choices = visibleSystems.flatMap(system => {
    const allowed = new Set(system.grants.map(grant => grant.experiment));
    return (metadata[system.key]?.rows || [])
      .filter(row => row.owner === system.owner && row.mac_address === system.mac_address
        && (allowed.has("*") || allowed.has(row.name)))
      .map(experiment => ({ key: experimentIdentity(experiment), experiment, system }));
  });
  const chosen = choices.find(choice => choice.key === filters.experiment);
  const loading = visibleSystems.some(system => !metadata[system.key] || metadata[system.key].status === "loading");
  const failures = visibleSystems.filter(system => metadata[system.key]?.status === "error");
  const emptySystem = selectedSystem?.canManage && metadata[selectedSystem.key]?.status === "ready"
    && metadata[selectedSystem.key].rows.length === 0;
  const canOpen = Boolean(selectedKey && metadata[selectedKey]?.status === "ready");

  useEffect(() => {
    if (resume && selectedSystem?.key === resume.system && canOpen && (!resume.experiment || chosen)) {
      onOpen({ system: selectedSystem, experiments: choices.map(choice => choice.experiment), experiment: chosen?.experiment ?? null }, true);
    }
  }, [resume, selectedSystem, canOpen, chosen, choices, onOpen]);
  function changeOwner(next: string) {
    const compatible = selectedSystem && (!next || selectedSystem.owner === next);
    setFilters({ owner: next, system: compatible ? selectedSystem.key : "", experiment: compatible && chosen ? chosen.key : "" });
  }
  function changeSystem(key: string) {
    setFilters({ owner: filters.owner, system: key,
      experiment: key === selectedSystem?.key && chosen ? chosen.key : "" });
  }
  function changeExperiment(key: string) {
    const choice = choices.find(row => row.key === key);
    setFilters({ owner: filters.owner, system: choice?.system.key || selectedSystem?.key || "", experiment: key });
  }
  function open() {
    if (!canOpen || !selectedSystem) return;
    onOpen({
      system: selectedSystem,
      experiments: choices.map(choice => choice.experiment),
      experiment: chosen?.experiment ?? null,
    });
  }
  return (
    <main className="reg-access">
      <section className="reg-panel reg-entry-panel reg-picker" aria-label="Open a dashboard">
        {entryAccount}
        <h1>Open a dashboard</h1>
        <div className="reg-picker-fields">
        {owners.length > 1 ? (
          <label htmlFor="reg-picker-owner">Owner (optional)
            <select id="reg-picker-owner" value={owner} onChange={event => changeOwner(event.target.value)}>
              <option value="">All owners</option>
              {owners.map(value => <option key={value} value={value}>{readableText(value, identifiers) || "Owner"}</option>)}
            </select>
          </label>
        ) : ownerSystems.length !== 1 && owners.length === 1 ? (
          <p className="reg-owner-summary">Owner: <strong>{readableText(owners[0], identifiers) || "Owner"}</strong></p>
        ) : null}
        {ownerSystems.length === 1 && selectedSystem ? (
          <div className="reg-system-summary">
            <h2>{selectedSystem.label}</h2>
            <p>{readableText(selectedSystem.owner, identifiers) || "Owner"}</p>
          </div>
        ) : ownerSystems.length > 1 ? (
          <label htmlFor="reg-picker-system">System
            <select id="reg-picker-system" value={selectedSystem?.key || ""} onChange={event => changeSystem(event.target.value)}>
              <option value="">Choose system</option>
              {ownerSystems.map(system => <option key={system.key} value={system.key}>{system.label}</option>)}
            </select>
          </label>
        ) : null}
        {selectedSystem && <label className="reg-picker-experiment" htmlFor="reg-picker-experiment">Experiment (optional)
          <select id="reg-picker-experiment" value={chosen?.key || ""} onChange={event => changeExperiment(event.target.value)}
            disabled={!choices.length}>
            <option value="">All accessible experiments</option>
            {choices.map(choice => <option key={choice.key} value={choice.key}>{readableText(choice.experiment.name, identifiers) || "Unnamed experiment"}</option>)}
          </select>
        </label>}
        </div>
        {loading && <p role="status">Loading experiments…</p>}
        {failures.map(system => <p role="alert" key={system.key}>Could not load experiments for {system.label}. Please try again.</p>)}
        {failures.length > 0 && <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry metadata</button>}
        {!loading && !failures.length && !choices.length && (selectedSystem || !systems.length) && (
          <p role="status">{systems.length ? "No accessible experiments on this system." : "No current Field4D permissions for this account."}</p>
        )}
        {emptySystem && <p className="reg-picker-note">This system has no experiments. You can open its management dashboard.</p>}
        {/* A stable key keeps re-renders steady; a different empty system gets a fresh pair of beats. */}
        <button key={emptySystem ? selectedKey : "open-dashboard"}
          className={emptySystem ? "reg-empty-system-heartbeat" : undefined}
          type="button" disabled={!canOpen} onClick={open}>Open dashboard</button>
      </section>
    </main>
  );
}
