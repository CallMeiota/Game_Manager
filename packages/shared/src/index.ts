export { stripArchiveNameFromExecutablePath } from "./paths.js";
export {
  AppUpdateErrorCode,
  appUpdateManifestSchema,
  formatUpdaterLaunchArgv,
  installerFileNameFromPath,
  parseUpdaterLaunchArgsFromArgv,
  releasePublishRequestSchema,
  releaseValidateRequestSchema,
  serializeAppUpdateManifest,
  updaterLaunchArgsSchema,
  versionedInstallerFileName,
  type AppUpdateCheckResponse,
  type AppUpdateDownloadResponse,
  type AppUpdateErrorCode as AppUpdateErrorCodeType,
  type AppUpdateManifest,
  type AppUpdateProgressEvent,
  type ReleaseHistoryItem,
  type ReleasePublishRequest,
  type ReleaseValidateRequest,
  type ReleaseValidateResponse,
  type UpdaterLaunchArgs
} from "./updates.js";

export type GameStatus = "draft" | "published" | "disabled";

export type Game = {
  id: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  dropboxPath: string;
  version: string;
  /** When true the launcher hides version text for this game (e.g. games with no meaningful version). */
  hideVersion: boolean;
  sizeLabel: string;
  /** Relative path to the game .exe inside the extracted archive (owner-configured). */
  executableRelativePath: string;
  enabled: boolean;
  status: GameStatus;
  isDeluxeEdition: boolean;
  includesAllDLC: boolean;
  isGotyEdition: boolean;
  /** NieR:Automata-style "Game of the YoRHa Edition" badge. */
  isYorhaEdition: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PublicGame = Omit<Game, "dropboxPath">;

export type ActivationCode = {
  id: string;
  code: string;
  /** Optional owner-assigned friendly label (not a login username). */
  assignedName: string;
  maxUses: number;
  uses: number;
  enabled: boolean;
  disabled: boolean;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  devices: ActivatedDevice[];
};

export type ActivatedDevice = {
  id: string;
  label: string;
  platform: string;
  createdAt: string;
  lastSeenAt: string;
};

export type ActivationResponse = {
  token: string;
  device: ActivatedDevice;
  /** Friendly label from the activation code, if the owner set one. */
  assignedName: string;
};

export type DownloadLinkResponse = {
  url: string;
  expiresAt: string | null;
};
