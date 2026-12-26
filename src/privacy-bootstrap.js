// Imported first by the shell. Recover a partial restore before other
// modules initialize their snapshots of settings, recent tabs or chats.
import { initPrivacy } from './privacy.js';

export const privacyRecovery = initPrivacy();
