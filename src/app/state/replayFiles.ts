/** Opening exported replay recordings (.imrp) in the app (M3): decode + validate with the export module's parser. */
import { decodeReplay } from '@/export';
import { navigate } from '../router';
import { useLab } from './labStore';
import { useUi } from './uiStore';

/** Larger files are refused before reading (the decoder enforces its own, stricter limits too). */
export const MAX_REPLAY_FILE_BYTES = 96 * 1024 * 1024;

/**
 * Read a replay file, validate it (`decodeReplay` never throws and checks structure, sizes and the scene),
 * and show it in the Lab viewport. Returns an error message, or null on success.
 */
export async function openReplayFile(file: Blob & { name?: string }): Promise<string | null> {
  if (file.size > MAX_REPLAY_FILE_BYTES) return 'That file is too large to be a replay recording.';
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (e) { return `Could not read the file: ${e instanceof Error ? e.message : String(e)}`; }
  const res = decodeReplay(bytes);
  if (!res.ok || !res.replay) {
    const first = res.issues.find((i) => i.severity === 'error') ?? res.issues[0];
    return `Not a valid replay recording${first ? `: ${first.path ? `${first.path}: ` : ''}${first.message}` : '.'}`;
  }
  if (res.replay.frameCount < 1) return 'This replay recording has no frames.';
  useLab.getState().openReplay({ replay: res.replay, name: (file.name ?? 'replay').replace(/\.imrp$/i, '') });
  navigate('lab');
  return null;
}

/** File-input handler: opens the file and reports failures as a toast. */
export async function openReplayFromInput(file: File | undefined): Promise<boolean> {
  if (!file) return false;
  const err = await openReplayFile(file);
  if (err) { useUi.getState().showToast(err); return false; }
  useUi.getState().showToast(`Showing replay “${file.name}”.`);
  return true;
}
