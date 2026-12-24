import { IpcChannel } from '@shared/ipc';
import {
  launcherSyncStatus,
  setLauncherSyncEnabled,
  syncLauncherNow,
} from '../../services/launcherSync';
import { handle } from '../handle';

export function registerLauncherChannels(): void {
  handle(IpcChannel.launcherStatus, () => launcherSyncStatus());
  handle(IpcChannel.launcherSetEnabled, (_event, enabled: boolean) =>
    setLauncherSyncEnabled(enabled),
  );
  handle(IpcChannel.launcherSyncNow, () => syncLauncherNow());
}
