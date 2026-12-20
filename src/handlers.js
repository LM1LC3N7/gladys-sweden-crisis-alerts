// -----------------------------------------------------------------------------
// The SDK handlers, wired to the app. Shared by index.js and the tests, so the
// tests run the exact wiring of the container. Every handler is registered
// before connect(). Nothing is ever commanded: no setValue handler.
// -----------------------------------------------------------------------------

import { ACTIONS, SCENE_ACTIONS } from './constants.js';

export function registerHandlers(gladys, app, logger) {
  // Discovery: one device per county chosen.
  gladys.onScanRequest(() => app.scan());
  gladys.onDeviceCreated((device) => app.onDeviceCreated(device));

  // Configuration screen button.
  gladys.onAction(ACTIONS.TEST, () => app.testConnection());

  // Scene action: the last reading of a county.
  gladys.onSceneAction(SCENE_ACTIONS.GET, (fields) => app.getCrisisInfo(fields));

  // Configuration saved by the user: its complete new values.
  gladys.onConfigUpdated((config) => app.start(config));

  // Every connection: the config read again (retried for ever), then start.
  gladys.on('connected', async () => {
    try {
      await app.connected();
    } catch (err) {
      logger?.error(`Start failed (${err?.name ?? 'Error'})`);
    }
  });
  gladys.on('disconnected', () => app.stop());
}
