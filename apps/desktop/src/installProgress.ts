export type InstallPhase =
  | "preparing"
  | "downloading"
  | "validating"
  | "extracting"
  | "installing"
  | "installed"
  | "failed"
  | "cancelled";

export type InstallProgressState = {
  phase: InstallPhase;
  phaseProgress: number | null;
  overallProgress: number;
  detail?: string;
};

const PHASE_RANGE: Record<Exclude<InstallPhase, "installed" | "failed" | "cancelled">, [number, number]> = {
  preparing: [0, 3],
  downloading: [3, 70],
  validating: [70, 78],
  extracting: [78, 95],
  installing: [95, 100]
};

export function phaseLabel(phase: InstallPhase): string {
  switch (phase) {
    case "preparing":
      return "Preparing";
    case "downloading":
      return "Downloading";
    case "validating":
      return "Validating";
    case "extracting":
      return "Extracting";
    case "installing":
      return "Installing";
    case "installed":
      return "Installed";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
  }
}

export function buildInstallProgress(
  phase: InstallPhase,
  phaseProgress: number | null,
  detail?: string
): InstallProgressState {
  const range = PHASE_RANGE[phase as keyof typeof PHASE_RANGE];
  let overallProgress = 100;
  if (range) {
    const [start, end] = range;
    if (phaseProgress == null) {
      overallProgress = Math.round(start + (end - start) * 0.35);
    } else {
      const clamped = Math.max(0, Math.min(100, phaseProgress));
      overallProgress = Math.round(start + ((end - start) * clamped) / 100);
    }
  } else if (phase === "installed") {
    overallProgress = 100;
  } else if (phase === "failed" || phase === "cancelled") {
    overallProgress = 0;
  }
  return { phase, phaseProgress, overallProgress, detail };
}

export function installProgressFromDownload(
  downloadStatus: "preparing" | "downloading" | "extracting",
  percent: number,
  bytesPerSecond: number
): InstallProgressState {
  if (downloadStatus === "preparing") {
    return buildInstallProgress("preparing", null, "Requesting secure link...");
  }
  if (downloadStatus === "downloading") {
    const detail = bytesPerSecond > 0 ? undefined : "Starting...";
    return buildInstallProgress("downloading", percent, detail);
  }
  return buildInstallProgress("validating", null, "Preparing install...");
}

export function installMetaLine(progress: InstallProgressState | undefined): string | null {
  if (!progress) return null;
  if (progress.phase === "installed") return "Installed";
  const label = phaseLabel(progress.phase);
  if (progress.phaseProgress != null || progress.phase === "downloading") {
    const displayPercent = progress.phaseProgress ?? progress.overallProgress;
    return `${displayPercent}% • ${label}`;
  }
  return label;
}
