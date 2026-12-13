import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_STATE = {
  initialized: false,
  seenVideoIds: [],
  notifiedLiveIds: [],
};

const MAX_STORED_IDS = 200;

/**
 * Loads the persisted state JSON file, returning a clean default on first run.
 */
export function loadState(stateFile) {
  if (!fs.existsSync(stateFile)) {
    return { ...DEFAULT_STATE, seenVideoIds: [], notifiedLiveIds: [] };
  }

  const raw = fs.readFileSync(stateFile, 'utf8').trim();
  if (!raw) {
    return { ...DEFAULT_STATE, seenVideoIds: [], notifiedLiveIds: [] };
  }

  const parsed = JSON.parse(raw);
  return {
    initialized: Boolean(parsed.initialized),
    seenVideoIds: Array.isArray(parsed.seenVideoIds) ? parsed.seenVideoIds : [],
    notifiedLiveIds: Array.isArray(parsed.notifiedLiveIds) ? parsed.notifiedLiveIds : [],
  };
}

/**
 * Persists state to disk, keeping bounded arrays so state.json stays small.
 */
export function saveState(stateFile, state) {
  const dir = path.dirname(stateFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const trimmed = {
    initialized: Boolean(state.initialized),
    seenVideoIds: state.seenVideoIds.slice(-MAX_STORED_IDS),
    notifiedLiveIds: state.notifiedLiveIds.slice(-MAX_STORED_IDS),
  };

  fs.writeFileSync(stateFile, JSON.stringify(trimmed, null, 2) + '\n', 'utf8');
}
