import { useEffect, useState } from 'react';
import type { LauncherSyncStatus } from '@shared/types';
import { errorMessage, mco } from '../lib/ipc';
import { useMcoData } from '../lib/useMcoData';
import { UsersIcon } from './icons';

const REFRESH_MS = 5_000;

const CHIP: Record<LauncherSyncStatus['state'], { className: string; label: string } | null> = {
  off: null,
  synced: { className: 'chip chip--ok', label: 'Up to date' },
  pending: { className: 'chip', label: 'Changes pending' },
  'waiting-for-launcher': { className: 'chip', label: 'Waiting for launcher to close' },
  error: { className: 'chip chip--danger', label: 'Sync failed' },
};

/** Settings → EVE launcher groups: mirrors chosen tags into the launcher's launch groups. */
export default function LauncherSyncPanel() {
  const { data: status, error, setData, setError, reload } = useMcoData<LauncherSyncStatus>(() =>
    mco.launcher.status(),
  );
  const [busy, setBusy] = useState(false);
  const enabled = status?.enabled ?? false;

  // The main process syncs on its own schedule; follow it while the page is open.
  useEffect(() => {
    if (!enabled || busy || error !== null) return;
    const timer = setInterval(() => void reload(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled, busy, error, reload]);

  async function run(action: () => Promise<LauncherSyncStatus>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      setData(await action());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(): Promise<void> {
    if (
      !enabled &&
      !(await mco.system.confirm(
        "To change launch groups, MCO has to unlock and rewrite the EVE launcher's saved data, " +
          "which also holds your accounts' sign-in tokens. MCO changes only the groups, keeps none " +
          'of the sign-in data, and backs the file up first. This is not an official CCP feature, ' +
          'and if a write goes wrong you may have to sign in to your accounts again.',
        'Turn on',
      ))
    ) {
      return;
    }
    await run(() => mco.launcher.setEnabled(!enabled));
  }

  if (status && !status.supported) return null;
  const chip = status ? CHIP[status.state] : null;
  const last = status?.lastSync;

  return (
    <div className="settings-section" data-testid="launcher-panel">
      <h3>
        <UsersIcon size={15} />
        EVE launcher groups
        {chip && <span className={chip.className}>{chip.label}</span>}
      </h3>
      <p className="muted">
        Keeps a launch group in the EVE launcher for each tag you pick on the Tags page. Only
        characters already in the launcher are included, and groups you made yourself are left
        alone. Changes are applied while the launcher is closed, so quit it (tray icon included) to
        pick them up.
      </p>
      <label className="muted">
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy || !status || (!status.installed && !enabled)}
          onChange={() => void toggle()}
          data-testid="launcher-sync-toggle"
        />{' '}
        Sync chosen tags to launch groups
      </label>
      {enabled && status?.selectedTags === 0 && (
        <p className="muted" data-testid="launcher-no-tags">
          No tags are picked yet. Tick &quot;Sync to launch group&quot; on a tag in the Tags page.
        </p>
      )}
      {status && !status.installed && (
        <p className="muted">The EVE launcher&apos;s data was not found on this computer.</p>
      )}
      {enabled && status?.installed && (
        <div className="settings-actions">
          <button
            type="button"
            className="btn-sm"
            disabled={busy}
            onClick={() => void run(() => mco.launcher.syncNow())}
            data-testid="launcher-sync-now"
          >
            Sync now
          </button>
          {last && (
            <span className="muted">
              Last synced {new Date(last.at).toLocaleString()}: {last.groups} group(s),{' '}
              {last.members} character(s)
            </span>
          )}
        </div>
      )}
      {enabled && last && last.sameAccount > 0 && (
        <p className="muted">
          {last.sameAccount} character(s) left out: a launch group holds one character per account.
        </p>
      )}
      {enabled && status && !status.automatic && (
        <p className="muted">On the dev database, tags sync only when you press Sync now.</p>
      )}
      {(error ?? status?.error) && <div className="error-box">{error ?? status?.error}</div>}
    </div>
  );
}
