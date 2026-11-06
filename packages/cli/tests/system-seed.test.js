{
  "date": "2026-11-06",
  "scope": "Read-only helper and CLI probes; mutating arguments run only on a disposable copy. No full analysis, application tests, package publication or fixes.",
  "node": "v24.22.0",
  "npm": "11.19.1",
  "upstream": {
    "revision": "f9fcad0e56f1d7d9d78b9d7d58efc88d0fd41b83",
    "dirty": ""
  },
  "consumer": {
    "revision": "df343465f562e996cd8c2fc35dace2636f068c30",
    "dirty": " M .repoatlas/config.yaml\n M .repoatlas/knip.json\n M admin-panel/index.html\n M admin-panel/package.json\n M admin-panel/src/app/layout/admin-app.module.css\n M admin-panel/src/app/layout/admin-app.tsx\n M admin-panel/src/app/main.tsx\n M admin-panel/src/features/administration/composition/geography-administration-feature.tsx\n M admin-panel/src/features/administration/domain/errors.ts\n M admin-panel/src/features/administration/infrastructure/adapters/admin-adapter.ts\n M admin-panel/src/features/administration/infrastructure/adapters/create-geography-administration-adapter.ts\n M admin-panel/src/features/administration/infrastructure/adapters/moderation-adapter.ts\n M admin-panel/src/features/administration/infrastructure/api/http.ts\n M admin-panel/src/features/administration/ui/components/geography-administration-view.tsx\n M admin-panel/src/features/administration/ui/components/geography-administration-view.types.ts\n M admin-panel/tests/setup.ts\n M client/package.json\n M client/src/app/layout/companion-app.tsx\n M client/src/app/layout/online-navigation.tsx\n M client/src/app/main.ts\n M client/src/features/capture-debug/application/ports/capture-debug-port.types.ts\n M client/src/features/capture-debug/application/use-cases/create-capture-lab.ts\n M client/src/features/capture-debug/composition/capture-debug-feature.tsx\n M client/src/features/capture-debug/domain/capture-options.ts\n M client/src/features/capture-debug/domain/capture-options.types.ts\n M client/src/features/capture-debug/domain/image-encoding-options.ts\n M client/src/features/capture-debug/infrastructure/adapters/create-lab-media.ts\n M client/src/features/capture-debug/ui/components/capture-debug-dialog.tsx\n M client/src/features/capture-debug/ui/components/capture-debug-launcher.tsx\n M client/src/features/capture-debug/ui/components/capture-image-format-picker.tsx\n M client/src/features/capture-debug/ui/components/capture-image-gallery.tsx\n M client/src/features/capture-debug/ui/components/capture-image-viewer.tsx\n M client/src/features/capture-debug/ui/components/capture-result-download.tsx\n M client/src/features/capture-debug/ui/components/capture-video-preview.tsx\n M client/src/features/capture-debug/ui/hooks/use-capture-lab.ts\n M client/src/features/capture-debug/ui/hooks/use-capture-lab.types.ts\n M client/src/features/capture-debug/ui/model/capture-result-history.ts\n M client/src/features/capture-debug/ui/model/formatters/capture-format.ts\n M client/src/features/capture-debug/ui/model/image-format-choices.ts\n M client/src/features/capture/application/ports/capture-port.types.ts\n M client/src/features/capture/application/ports/game-capture-source.types.ts\n M client/src/features/capture/application/use-cases/create-capture-session.ts\n M client/src/features/capture/application/use-cases/create-recording-controller.ts\n M client/src/features/capture/application/use-cases/create-screenshot-controller.ts\n M client/src/features/capture/composition/create-capture-media-processor.ts\n M client/src/features/capture/domain/capture-media-limits.ts\n M client/src/features/capture/infrastructure/adapters/capture-image-worker.ts\n M client/src/features/capture/infrastructure/adapters/capture-image-worker.types.ts\n M client/src/features/capture/infrastructure/adapters/capture-video-worker.ts\n M client/src/features/capture/infrastructure/adapters/capture-video-worker.types.ts\n M client/src/features/capture/infrastructure/adapters/create-browser-capture-engine.ts\n M client/src/features/capture/infrastructure/adapters/create-browser-media-processor.ts\n M client/src/features/capture/infrastructure/adapters/create-image-codec.ts\n M client/src/features/capture/infrastructure/adapters/create-shared-capture-runtime.ts\n M client/src/features/capture/infrastructure/adapters/create-video-codec.ts\n M client/src/features/capture/infrastructure/adapters/decode-browser-image.ts\n M client/src/features/capture/infrastructure/adapters/encode-video.ts\n M client/src/features/capture/infrastructure/adapters/open-video-input.ts\n M client/src/features/capture/ui/components/capture-controls.tsx\n M client/src/features/capture/ui/components/capture-panel.tsx\n M client/src/features/capture/ui/components/capture-preferences.tsx\n M client/src/features/capture/ui/components/capture-source-control.tsx\n M client/src/features/capture/ui/components/capture-status-feedback.ts\n M client/src/features/capture/ui/components/capture-workspace.tsx\n M client/src/features/capture/ui/state/selectors/capture-selectors.ts\n M client/src/features/diagnostics/ui/components/diagnostics.tsx\n M client/src/features/diagnostics/ui/components/input-debug.tsx\n M client/src/features/diagnostics/ui/components/system-issue-card.tsx\n M client/src/features/diagnostics/ui/components/system-issues.tsx\n M client/src/features/diagnostics/ui/hooks/ui-state/use-diagnostics.ts\n M client/src/features/diagnostics/ui/state/store/diagnostics-state.ts\n M client/src/features/diagnostics/ui/state/store/diagnostics-store.types.ts\n M client/src/features/image-annotations/application/ports/annotation-editor-port.types.ts\n M client/src/features/image-annotations/infrastructure/adapters/create-marker-editor.ts\n M client/src/features/image-annotations/ui/components/annotation-editor.tsx\n M client/src/features/image-annotations/ui/components/annotation-settings-bar.tsx\n M client/src/features/image-annotations/ui/components/focus-tool-button.tsx\n M client/src/features/library/composition/library-feature.tsx\n M client/src/features/library/infrastructure/adapters/create-online-library-adapter.ts\n M client/src/features/library/ui/components/account-dialog.tsx\n M client/src/features/library/ui/components/local-catalog-entry-actions.tsx\n M client/src/features/library/ui/components/local-submission-actions.tsx\n M client/src/features/local-library-management/ui/components/local-library-management.tsx\n M client/src/features/local-library-management/ui/components/management-workspace.tsx\n M client/src/features/location-detection/application/ports/location-detection-port.types.ts\n M client/src/features/location-detection/application/use-cases/create-automatic-calibration.ts\n M client/src/features/location-detection/application/use-cases/create-location-detection-runtime.ts\n M client/src/features/location-detection/application/use-cases/location-debug.ts\n M client/src/features/location-detection/composition/create-player-location-tracker.ts\n M client/src/features/location-detection/infrastructure/adapters/create-tesseract-ocr-adapter.ts\n M client/src/features/location-detection/infrastructure/adapters/encode-location-frame.ts\n M client/src/features/location-detection/infrastructure/adapters/prepare-hud-image.ts\n M client/src/features/location-detection/ui/components/location-calibration-dialog.tsx\n M client/src/features/location-detection/ui/components/location-calibration-preview.tsx\n M client/src/features/location-detection/ui/components/location-detection-debug.tsx\n M client/src/features/location-detection/ui/components/location-detection-settings.tsx\n M client/src/features/location-detection/ui/components/location-detection-status.tsx\n M client/src/features/location-detection/ui/components/location-detection-toggle.tsx\n M client/src/features/location-detection/ui/components/location-detection-unavailable.tsx\n M client/src/features/location-detection/ui/hooks/ui-state/use-location-detection.ts\n M client/src/features/location-detection/ui/state/store/location-detection-store.ts\n M client/src/features/maps-and-locations/composition/maps-and-locations-feature.tsx\n M client/src/features/maps-and-locations/infrastructure/adapters/create-server-maps-and-locations-adapter.ts\n M client/src/features/radar-localization/application/ports/radar-port.types.ts\n M client/src/features/radar-localization/application/use-cases/create-radar-runtime.ts\n M client/src/features/radar-localization/domain/radar-history.ts\n M client/src/features/radar-localization/infrastructure/adapters/encode-radar-frame.ts\n M client/src/features/radar-localization/ui/components/game-area-overlay.tsx\n M client/src/features/radar-localization/ui/components/radar-localization-feature.tsx\n M client/src/features/server-connections/application/use-cases/manage-server-connections.ts\n M client/src/features/server-connections/ui/components/server-connections.tsx\n M client/src/features/server-sync/application/use-cases/load-offline-library-board.ts\n M client/src/features/server-sync/ui/components/server-sync.tsx\n M client/src/features/server-sync/ui/hooks/use-offline-board.ts\n M client/src/features/settings/application/ports/settings-port.types.ts\n M client/src/features/settings/ui/components/general-settings.tsx\n M client/src/features/settings/ui/components/library-storage-settings.tsx\n M client/src/features/settings/ui/components/settings-confirmation.tsx\n M client/src/features/settings/ui/components/settings.tsx\n M client/src/features/settings/ui/components/shortcut-recorder.tsx\n M client/src/features/settings/ui/hooks/ui-state/use-settings.ts\n M client/src/features/settings/ui/state/store/settings-state.ts\n M client/src/features/settings/ui/state/store/settings-store.types.ts\n M client/src/features/viewer/application/ports/viewer-port.types.ts\n M client/src/features/viewer/application/use-cases/save-lineup-draft.ts\n M client/src/features/viewer/infrastructure/adapters/create-viewer-adapter.ts\n M client/src/features/viewer/ui/components/add-menu.tsx\n M client/src/features/viewer/ui/components/aim-mode-picker.tsx\n M client/src/features/viewer/ui/components/annotation-workspace.tsx\n M client/src/features/viewer/ui/components/combo-delete-dialog.tsx\n M client/src/features/viewer/ui/components/combo-dialog.tsx\n M client/src/features/viewer/ui/components/combo-route-map.tsx\n M client/src/features/viewer/ui/components/import-dialog.tsx\n M client/src/features/viewer/ui/components/library-identity.tsx\n M client/src/features/viewer/ui/components/lineup-context-menu.tsx\n M client/src/features/viewer/ui/components/lineup-delete-dialog.tsx\n M client/src/features/viewer/ui/components/lineup-details-step.tsx\n M client/src/features/viewer/ui/components/lineup-image-step.tsx\n M client/src/features/viewer/ui/components/lineup-information-dialog.tsx\n M client/src/features/viewer/ui/components/lineup-map-preview.tsx\n M client/src/features/viewer/ui/components/lineup-map-step.tsx\n M client/src/features/viewer/ui/components/lineup-position-step.tsx\n M client/src/features/viewer/ui/components/mechanics-editor.tsx\n M client/src/features/viewer/ui/components/player-location-card.tsx\n M client/src/features/viewer/ui/components/side-picker.tsx\n M client/src/features/viewer/ui/components/tactical-preview.tsx\n M client/src/features/viewer/ui/components/viewer.tsx\n M client/src/features/viewer/ui/hooks/ui-state/use-lineup-wizard-commands.ts\n M client/src/features/viewer/ui/hooks/ui-state/use-viewer.ts\n M client/src/features/viewer/ui/model/aim-mode-options.ts\n M client/src/features/viewer/ui/model/lineup-wizard.ts\n M client/src/features/viewer/ui/state/actions/viewer-actions.ts\n M client/src/features/viewer/ui/state/selectors/viewer-selectors.ts\n M client/src/features/viewer/ui/state/store/viewer-store.types.ts\n M client/src/shared/lib/capture-media.ts\n M client/src/shared/ui/components/analysis-diagnostics.tsx\n M client/src/shared/ui/components/toast-context.types.ts\n M client/src/shared/ui/components/toast-provider.tsx\n M client/tests/app/layout/companion-app.test.tsx\n M client/tests/features/capture-debug/application/create-capture-lab.test.ts\n M client/tests/features/capture-debug/domain/capture-options.test.ts\n M client/tests/features/capture-debug/ui/capture-result-history.test.ts\n M client/tests/features/capture/application/use-cases/capture-hud-dataset.test.ts\n M client/tests/features/capture/application/use-cases/create-capture-session.test.ts\n M client/tests/features/capture/infrastructure/create-browser-capture-engine.test.ts\n M client/tests/features/capture/infrastructure/create-shared-capture-runtime.test.tsx\n M client/tests/features/capture/infrastructure/create-video-codec.test.ts\n M client/tests/features/capture/infrastructure/decode-browser-image.test.ts\n M client/tests/features/capture/infrastructure/limit-video-frame-rate.test.ts\n M client/tests/features/capture/infrastructure/open-video-input.test.ts\n M client/tests/features/diagnostics/ui/components/input-debug.test.tsx\n M client/tests/features/diagnostics/ui/components/system-issues.test.tsx\n M client/tests/features/image-annotations/ui/components/annotation-editor.test.tsx\n M client/tests/features/library/ui/library.test.tsx\n M client/tests/features/local-library-management/ui/local-library-management.test.tsx\n M client/tests/features/location-detection/application/use-cases/location-debug.test.ts\n M client/tests/features/location-detection/application/use-cases/location-detection-runtime.test.ts\n M client/tests/features/location-detection/infrastructure/create-hud-calibration-adapter.test.ts\n M client/tests/features/location-detection/infrastructure/prepare-hud-image.test.ts\n M client/tests/features/location-detection/infrastructure/tesseract-ocr-adapter.test.ts\n M client/tests/features/location-detection/player-location-tracker.test.ts\n M client/tests/features/location-detection/ui/location-detection-debug.test.tsx\n M client/tests/features/location-detection/ui/location-detection-feature.test.tsx\n M client/tests/features/maps-and-locations/maps-workspace.test.tsx\n M client/tests/features/maps-and-locations/server-maps-adapter.test.ts\n M client/tests/features/maps-and-locations/server-maps-workspace.test.tsx\n M client/tests/features/maps-and-locations/use-maps-and-locations.test.tsx\n M client/tests/features/radar-localization/create-radar-runtime.test.ts\n M client/tests/features/radar-localization/radar-localization-panel.test.tsx\n M client/tests/features/server-connections/ui/server-connections.test.tsx\n M client/tests/features/settings/ui/components/general-settings.test.tsx\n M client/tests/features/viewer/ui/components/combo-dialog.test.tsx\n M client/tests/features/viewer/ui/components/import-dialog.test.tsx\n M client/tests/features/viewer/ui/components/lineup-map-step.test.tsx\n M client/tests/features/viewer/ui/components/lineup-media.test.tsx\n M client/tests/features/viewer/ui/components/mechanics-editor.test.tsx\n M client/tests/features/viewer/ui/components/viewer.test.tsx\n M client/tests/features/viewer/ui/state/lineup-wizard-store.test.ts\n M client/tests/setup.ts\n M client/tests/shared/tactical-map.test.tsx\n M desktop/capture-launch.mjs\n M desktop/main/bootstrap/index.ts\n M desktop/main/composition/create-session.ts\n M desktop/main/infrastructure/capture/capture-backend.ts\n M desktop/main/infrastructure/capture/capture-storage.ts\n M desktop/main/infrastructure/capture/register-capture.ts\n M desktop/main/infrastructure/catalog/lineup-media-editing.ts\n M desktop/main/infrastructure/diagnostics/system-issues.ts\n M desktop/main/infrastructure/input/evdev-helper/device-input.ts\n M desktop/main/infrastructure/input/evdev-helper/keyboard-input.ts\n M desktop/main/infrastructure/input/global-shortcut/global-shortcuts.ts\n M desktop/main/infrastructure/input/global-shortcut/portal-descriptors.ts\n M desktop/main/infrastructure/input/global-shortcut/portal-shortcuts.ts\n M desktop/main/infrastructure/input/linux/device-access.ts\n M desktop/main/infrastructure/ipc/register-ipc.ts\n M desktop/main/infrastructure/ipc/register-ipc.types.ts\n M desktop/main/infrastructure/location-detection/create-location-detection.ts\n M desktop/main/infrastructure/radar/engine/detection.py\n M desktop/main/infrastructure/radar/engine/engine.py\n M desktop/main/infrastructure/radar/engine/orientation.py\n M desktop/main/infrastructure/radar/engine/player.py\n M desktop/main/infrastructure/radar/engine/registration.py\n M desktop/main/infrastructure/radar/engine/rotation.py\n M desktop/main/infrastructure/radar/engine/worker.py\n M desktop/main/infrastructure/radar/radar-worker.ts\n M desktop/main/infrastructure/settings/library-storage.ts\n M desktop/main/infrastructure/settings/local-repository.ts\n M desktop/main/infrastructure/window/desktop-identity.ts\n M desktop/main/infrastructure/window/input-debug-window.ts\n M desktop/main/modules/library/application/library-exchange.ts\n M desktop/main/modules/library/application/local-library.ts\n M desktop/main/modules/library/application/ports/library-exchange.types.ts\n M desktop/main/modules/library/composition/library-exchange.ts\n M desktop/main/modules/library/infrastructure/adapters/library-files.ts\n M desktop/main/modules/library/infrastructure/adapters/remote-client.ts\n M desktop/main/modules/session/application/ports/session-operations.types.ts\n M desktop/main/modules/session/application/session-operations.ts\n M desktop/package.json\n M desktop/preload/index.ts\n M desktop/tests/e2e/aim-focus.spec.ts\n M desktop/tests/e2e/annotations.spec.ts\n M desktop/tests/e2e/capture-debug.spec.ts\n M desktop/tests/e2e/capture-hold.spec.ts\n M desktop/tests/e2e/capture-x11.spec.ts\n M desktop/tests/e2e/capture.spec.ts\n M desktop/tests/e2e/companion.spec.ts\n M desktop/tests/e2e/editing.spec.ts\n M desktop/tests/e2e/input-debug.spec.ts\n M desktop/tests/e2e/input-method.spec.ts\n M desktop/tests/e2e/library-exchange.spec.ts\n M desktop/tests/e2e/lineup-live-location.spec.ts\n M desktop/tests/e2e/local-library-management.spec.ts\n M desktop/tests/e2e/location-detection.spec.ts\n M desktop/tests/e2e/maps-and-locations.spec.ts\n M desktop/tests/e2e/mouse-buttons.spec.ts\n M desktop/tests/e2e/radar-area-overlay.spec.ts\n M desktop/tests/e2e/radar-localization.spec.ts\n M desktop/tests/e2e/radar-zones.spec.ts\n M desktop/tests/e2e/settings.spec.ts\n M desktop/tests/e2e/system-issues.spec.ts\n M desktop/tests/e2e/zone-navigation.spec.ts\n M desktop/tests/library/content-provenance.test.ts\n M desktop/tests/library/library-bridge.test.ts\n M desktop/tests/library/local-library.test.ts\n M desktop/tests/library/remote-client.test.ts\n M desktop/tests/radar/test_engine.py\n M desktop/tests/radar/test_orientation.py\n M desktop/tests/radar/test_quality.py\n M desktop/tests/radar/test_registration.py\n M desktop/tests/radar/test_rotation.py\n M desktop/tests/unit/capture-backend.test.ts\n M desktop/tests/unit/capture-sources.test.ts\n M desktop/tests/unit/capture-storage.test.ts\n M desktop/tests/unit/input-debug-window.test.ts\n M desktop/tests/unit/input-debug.test.ts\n M desktop/tests/unit/ipc-lifecycle.test.ts\n M desktop/tests/unit/keyboard-input.test.ts\n M desktop/tests/unit/linux-device-access.test.ts\n M desktop/tests/unit/local-repository.test.ts\n M desktop/tests/unit/location-detection.test.ts\n M desktop/tests/unit/portal-shortcuts.test.ts\n M desktop/tests/unit/radar-infrastructure.test.ts\n M desktop/tests/unit/radar-ipc.test.ts\n M desktop/tests/unit/radar-service.test.ts\n M desktop/tests/unit/session-application.test.ts\n M desktop/tests/unit/session-catalog.test.ts\n M desktop/tests/unit/session-editing.test.ts\n M desktop/tests/unit/session-input.test.ts\n M desktop/tests/unit/session-location-detection.test.ts\n M desktop/tests/unit/session-settings.test.ts\n M desktop/tests/unit/system-issues.test.ts\n M distribution/server/package-lock.json\n M distribution/server/package.json\n M docs/architecture/README.md\n M docs/architecture/application-settings.md\n M docs/architecture/desktop-runtime.md\n M docs/architecture/product-boundaries.md\n M docs/architecture/server-deployment.md\n M index.html\n M package-lock.json\n M package.json\n M packages.vitest.config.js\n M packages/admin-ui/package.json\n M packages/admin-ui/src/domain/types.ts\n M packages/admin-ui/src/infrastructure/submission-preview.ts\n M packages/admin-ui/src/ui/administration-navigation.tsx\n M packages/admin-ui/src/ui/moderation-feature.tsx\n M packages/admin-ui/src/ui/server-admin-feature.tsx\n M packages/admin-ui/src/ui/submission-detail.tsx\n M packages/admin-ui/tests/server-admin-feature.test.tsx\n M packages/admin-ui/tests/setup.ts\n M packages/admin-ui/tests/submission-preview.test.ts\n M packages/api-client/src/index.ts\n M packages/api-client/tests/api-client.test.ts\n M packages/app-shell/package.json\n M packages/app-shell/src/ui/online-workspace.tsx\n M packages/app-shell/src/ui/sidebar.tsx\n M packages/app-shell/src/ui/tactical-map.tsx\n M packages/app-shell/src/ui/workspace-topbar.tsx\n M packages/client-online/package.json\n M packages/client-online/src/application/ports/online-library-runtime-state.types.ts\n M packages/client-online/src/application/use-cases/create-online-library-runtime.ts\n M packages/client-online/src/ui/item-detail-view.tsx\n M packages/client-online/src/ui/online-library-view.tsx\n M packages/client-online/src/ui/state/actions.ts\n M packages/client-online/src/ui/state/online-library-state.types.ts\n M packages/client-online/src/ui/views/account-view.tsx\n M packages/client-online/src/ui/views/login-form.tsx\n M packages/client-online/src/ui/views/submissions-view.tsx\n M packages/client-online/tests/online-library-runtime.test.ts\n M packages/client-online/tsconfig.tests.json\n M packages/client-online/vitest.config.js\n M packages/companion-core/src/domain/location-detection/location-detection.ts\n M packages/companion-core/tests/domain/location-detection.test.ts\n M packages/desktop-contracts/package.json\n M packages/desktop-contracts/src/bridge/companion-bridge.ts\n M packages/desktop-contracts/src/dto/input-debug.ts\n M packages/desktop-contracts/src/dto/library.ts\n M packages/desktop-contracts/src/dto/lineup-media.ts\n M packages/desktop-contracts/src/dto/location-detection.ts\n M packages/desktop-contracts/src/dto/radar.ts\n M packages/desktop-contracts/src/dto/session.ts\n M packages/desktop-contracts/src/dto/system-issue.ts\n M packages/desktop-contracts/src/index.ts\n M packages/desktop-contracts/tests/location-detection.test.ts\n M packages/geography-ui/package.json\n M packages/geography-ui/src/application/use-cases/edit-geography.ts\n M packages/geography-ui/src/infrastructure/adapters/read-geography-image.ts\n M packages/geography-ui/src/ui/components/confirmation-dialog.tsx\n M packages/geography-ui/src/ui/components/content-information-dialog.tsx\n M packages/geography-ui/src/ui/components/linked-zones.tsx\n M packages/geography-ui/src/ui/components/location-image.tsx\n M packages/geography-ui/src/ui/components/location-inspector.tsx\n M packages/geography-ui/src/ui/components/map-picker.tsx\n M packages/geography-ui/src/ui/components/maps-and-locations.tsx\n M packages/geography-ui/src/ui/components/places-list.tsx\n M packages/geography-ui/src/ui/components/position-editor.tsx\n M packages/geography-ui/src/ui/components/server-maps-and-locations.tsx\n M packages/geography-ui/src/ui/hooks/use-maps-and-locations.ts\n M packages/geography-ui/src/ui/model/content-information.ts\n M packages/geography-ui/src/ui/model/entity-information.ts\n M packages/geography-ui/src/ui/model/map-data.ts\n M packages/geography-ui/tests/edit-geography-rules.test.ts\n M packages/geography-ui/tests/edit-geography.test.ts\n M packages/library-domain/src/index.ts\n M packages/library-domain/tests/library-domain.test.ts\n M packages/library-storage/src/index.ts\n M packages/library-storage/tests/index.test.ts\n M packages/library-ui/package.json\n M packages/library-ui/src/infrastructure/adapters/annotation-fonts.ts\n M packages/library-ui/src/infrastructure/adapters/marker-state.ts\n M packages/library-ui/src/ui/annotation-zoom-controls.tsx\n M packages/library-ui/src/ui/catalog-browser.tsx\n M packages/library-ui/src/ui/catalog-browser.types.ts\n M packages/library-ui/src/ui/catalog-combo-detail.tsx\n M packages/library-ui/src/ui/catalog-detail-view.tsx\n M packages/library-ui/src/ui/catalog-entry-list.tsx\n M packages/library-ui/src/ui/catalog-entry-presentation.tsx\n M packages/library-ui/src/ui/catalog-filter-bar.tsx\n M packages/library-ui/src/ui/catalog-filter-controls.tsx\n M packages/library-ui/src/ui/catalog-lineup-detail.tsx\n M packages/library-ui/src/ui/catalog-lineup-media.tsx\n M packages/library-ui/src/ui/catalog-map-preview.tsx\n M packages/library-ui/src/ui/catalog-mechanics-summary.tsx\n M packages/library-ui/src/ui/public-author.tsx\n M packages/library-ui/tests/catalog-browser.test.tsx\n M packages/library-ui/vitest.config.js\n M scripts/copy-package-assets.mjs\n M scripts/export-server.mjs\n M scripts/product-boundaries.mjs\n M scripts/test-public-packages.mjs\n M server/package.json\n M server/src/app/plugins/admin-panel.ts\n M server/src/modules/library/application/service.ts\n M server/tests/admin-panel.test.ts\n M tests/e2e/public-catalog.spec.ts\n M tests/e2e/remote-library.spec.ts\n M tests/e2e/server-admin.spec.ts\n M tsconfig.json\n M web/index.html\n M web/package.json\n M web/src/app/layout/web-app.module.css\n M web/src/app/layout/web-app.tsx\n M web/src/app/main.ts\n M web/src/features/catalog/infrastructure/adapters/create-public-catalog-adapter.ts\n M web/src/features/catalog/infrastructure/api/public-catalog-api.ts\n M web/src/features/online/infrastructure/adapters/create-official-online-library-adapter.ts\n M web/src/features/online/infrastructure/adapters/decode-official-submission-archive.ts\n M web/src/features/online/ui/components/refresh-catalog-button.tsx\n M web/tests/setup.ts\n?? .repoatlas/reports/2026-11-06-i18n-type-locality-version.md\n?? .repoatlas/reports/2026-11-06-workspace-eslint-autofix.md\n?? client/src/features/radar-localization/ui/radar-reason-text.ts\n?? client/src/features/radar-localization/ui/radar-stage-text.ts\n?? client/tests/features/radar-localization/radar-reason-text.test.ts\n?? client/tests/features/radar-localization/radar-stage-text.test.ts\n?? client/tests/features/viewer/infrastructure/create-viewer-adapter.test.ts\n?? desktop/main/infrastructure/radar/engine/reasons.py\n?? desktop/tests/e2e/lineup-wizard-helpers.ts\n?? desktop/tests/unit/library-storage.test.ts\n?? desktop/tests/unit/session-geography.test.ts\n?? docs/architecture/internationalization.md\n?? packages/client-online/tests/online-library-view.test.tsx\n?? packages/i18n/\n?? packages/library-ui/tests/setup.ts\n?? scripts/audit-i18n-ui.mjs\n?? scripts/check-i18n.mjs\n?? scripts/sync-i18n-resources.mjs\n"
  },
  "cli": "/home/vv/Desktop/repoatlas-analyzer/packages/cli/bin/repoatlas.js",
  "analyzerRoot": "/home/vv/Desktop/repoatlas-analyzer/packages/analyzer",
  "analyzerEntry": "/home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/public/index.js",
  "config": {
    "path": "/home/vv/Desktop/execbook/.repoatlas/config.yaml",
    "sha256Before": "e815fbe68aaf52ac222782a4d04c81fb7f7e38f4e9e0f6c0639b035378050512",
    "loadSucceeded": true,
    "applications": [
      {
        "id": "renderer",
        "profile": {
          "id": "react-client",
          "version": 1
        },
        "architecture": {
          "profile": "feature-layered",
          "version": 2
        }
      },
      {
        "id": "api",
        "profile": {
          "id": "node-server",
          "version": 1
        },
        "architecture": {
          "profile": "module-layered",
          "version": 1
        }
      },
      {
        "id": "desktop",
        "profile": {
          "id": "node-server",
          "version": 1
        },
        "architecture": {
          "profile": "module-layered",
          "version": 1
        }
      },
      {
        "id": "admin-panel",
        "profile": {
          "id": "react-client",
          "version": 1
        },
        "architecture": {
          "profile": "feature-layered",
          "version": 2
        }
      },
      {
        "id": "web",
        "profile": {
          "id": "react-client",
          "version": 1
        },
        "architecture": {
          "profile": "feature-layered",
          "version": 2
        }
      }
    ],
    "sha256After": "e815fbe68aaf52ac222782a4d04c81fb7f7e38f4e9e0f6c0639b035378050512"
  },
  "helper": {
    "minimalInputs": {
      "minimalClient": {
        "id": "client",
        "profile": {
          "id": "react-client"
        },
        "architecture": {
          "profile": "feature-layered",
          "version": 2
        },
        "paths": {
          "source": "client/src",
          "units": "client/src/features",
          "tests": "client/tests"
        },
        "units": [
          {
            "id": "orders"
          }
        ]
      },
      "minimalServer": {
        "id": "api",
        "profile": {
          "id": "node-server"
        },
        "architecture": {
          "profile": "module-layered",
          "version": 1
        }
      }
    },
    "clientsOnly": {
      "status": "success",
      "count": 1,
      "owners": [
        "client"
      ]
    },
    "mixed": {
      "status": "error",
      "name": "TypeError",
      "message": "architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.",
      "stack": "TypeError: architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.\n    at normalizeArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:28:11)\n    at createReferenceArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:55:19)\n    at file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:12:18\n    at Array.flatMap (<anonymous>)\n    at ruleApplicationReferences (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:8:29)\n    at invoke (file:///tmp/repoatlas-review-probe.mjs:23:22)\n    at file:///tmp/repoatlas-review-probe.mjs:38:125"
    },
    "serverOnly": {
      "status": "error",
      "name": "TypeError",
      "message": "architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.",
      "stack": "TypeError: architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.\n    at normalizeArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:28:11)\n    at createReferenceArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:55:19)\n    at file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:12:18\n    at Array.flatMap (<anonymous>)\n    at ruleApplicationReferences (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:8:29)\n    at invoke (file:///tmp/repoatlas-review-probe.mjs:23:22)\n    at file:///tmp/repoatlas-review-probe.mjs:38:195"
    },
    "actualModel": {
      "status": "error",
      "name": "TypeError",
      "message": "architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.",
      "stack": "TypeError: architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.\n    at normalizeArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:28:11)\n    at createReferenceArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:55:19)\n    at file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:12:18\n    at Array.flatMap (<anonymous>)\n    at ruleApplicationReferences (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:8:29)\n    at invoke (file:///tmp/repoatlas-review-probe.mjs:23:22)\n    at file:///tmp/repoatlas-review-probe.mjs:38:251"
    },
    "perApplication": [
      {
        "id": "renderer",
        "result": {
          "status": "success",
          "count": 13,
          "owners": [
            "renderer"
          ]
        }
      },
      {
        "id": "api",
        "result": {
          "status": "error",
          "name": "TypeError",
          "message": "architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.",
          "stack": "TypeError: architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.\n    at normalizeArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:28:11)\n    at createReferenceArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:55:19)\n    at file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:12:18\n    at Array.flatMap (<anonymous>)\n    at ruleApplicationReferences (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:8:29)\n    at invoke (file:///tmp/repoatlas-review-probe.mjs:23:22)\n    at file:///tmp/repoatlas-review-probe.mjs:38:332\n    at Array.map (<anonymous>)\n    at file:///tmp/repoatlas-review-probe.mjs:38:302"
        }
      },
      {
        "id": "desktop",
        "result": {
          "status": "error",
          "name": "TypeError",
          "message": "architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.",
          "stack": "TypeError: architecture.version must be 2. To reinitialize an older repository, move .repoatlas/config.yaml to a backup, run `repoatlas init`, then configure the intended architecture decisions and restore your repository settings. Initialization preserves existing files and does not migrate architecture contracts.\n    at normalizeArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:28:11)\n    at createReferenceArchitecture (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/domain/architecture/reference.js:55:19)\n    at file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:12:18\n    at Array.flatMap (<anonymous>)\n    at ruleApplicationReferences (file:///home/vv/Desktop/repoatlas-analyzer/packages/analyzer/src/infrastructure/repository/rule-application-context.js:8:29)\n    at invoke (file:///tmp/repoatlas-review-probe.mjs:23:22)\n    at file:///tmp/repoatlas-review-probe.mjs:38:332\n    at Array.map (<anonymous>)\n    at file:///tmp/repoatlas-review-probe.mjs:38:302"
        }
      },
      {
        "id": "admin-panel",
        "result": {
          "status": "success",
          "count": 1,
          "owners": [
            "admin-panel"
          ]
        }
      },
      {
        "id": "web",
        "result": {
          "status": "success",
          "count": 2,
          "owners": [
            "web"
          ]
        }
      }
    ]
  },
  "cliCommands": [
    {
      "command": [
        "/home/vv/.nvm/versions/node/v24.22.0/bin/node",
        "/home/vv/Desktop/repoatlas-analyzer/packages/cli/bin/repoatlas.js",
        "lint",
        "--help"
      ],
      "cwd": "/home/vv/Desktop/execbook",
      "exit": 0,
      "stdout": "repoatlas lint — Run ESLint, type-locality and repository extension lint checks.\n\nUsage:\n  repoatlas lint [options] [eslint args]\n\nOptions:\n  --format text|json    Diagnostic output (default: tools.output.format in config, otherwise text).\n  --owner ID            Analyze a selected managed workspace; repeat for additional owners (mutually exclusive with --affected).\n  --affected PATH       Analyze workspaces affected by a changed repository path; repeat for additional paths (mutually exclusive with --owner).\n  --workers N           Maximum analysis concurrency (positive integer).\n  --memory-budget MB    Total analysis memory budget in megabytes (positive integer).\n  --worker-memory MB    Memory budget per worker in megabytes (positive integer).\n  --timeout MS          Analysis timeout in milliseconds (positive integer).\n  --analysis-cache DIR  Opt-in directory for the analysis syntax cache.\n  --checks-only         Run lint checks without ESLint.\n  --eslint-only         Run ESLint without the other lint checks.\n  -h, --help            Show help for this command without running it.\n\nExamples:\n  repoatlas lint\n  repoatlas lint --eslint-only\n\nNotes:\n  Requires .repoatlas/config.yaml. Run repoatlas init to prepare an existing repository.\n  Analysis does not create or update RepoAtlas configuration files.\n  Example: repoatlas lint --eslint-only --fix.\n  Additional file patterns and ESLint options such as --fix or --cache are forwarded to ESLint only.\n  The repository model accepts only --checks-only and --eslint-only; options such as --fix, --cache and additional file patterns are rejected before execution.\n  --fix modifies only findings with an ESLint autofix; other findings still require the repair described in their diagnostics. RepoAtlas owns ESLint config, reporting and failure policy.\n  --checks-only and --eslint-only are mutually exclusive; they select only the lint portion of a check.\n\nSee also: repoatlas --help; repoatlas help lint\n",
      "stderr": "",
      "error": null
    },
    {
      "command": [
        "/home/vv/.nvm/versions/node/v24.22.0/bin/node",
        "/home/vv/Desktop/repoatlas-analyzer/packages/cli/bin/repoatlas.js",
        "reference",
        "--help"
      ],
      "cwd": "/home/vv/Desktop/execbook",
      "exit": 0,
      "stdout": "repoatlas reference — Show the reference tree for configured or default architecture choices.\n\nUsage:\n  repoatlas reference [options]\n\nOptions:\n  --feature NAME                  Feature name to generate or display (default: example).\n  --preset MODULE=PRESET@VERSION  Select a versioned module preset for the named feature; e.g. backend-integration=standard@1 (requires --feature).\n  --layer ROLE=NAME               Rename a configurable layer; ui is fixed. Repeat for different roles, e.g. domain=model.\n  --blueprint ID                  Starting architecture blueprint; list IDs with repoatlas decisions.\n  --decision ID=OPTION            Select a repository/template-scoped architecture choice; repeat for different IDs.\n  --feature-decision ID=OPTION    Select a decision for the named feature only; requires --feature and rejects repository-scoped decisions.\n  --extension ID=true|false       Enable or disable an architecture capability; repeat for different IDs.\n  --format text|json              Output format (default: text).\n  -h, --help                      Show help for this command without running it.\n\nExamples:\n  repoatlas reference --feature orders\n  repoatlas reference --feature orders --extension backend-integration=true --decision api-contracts=dto --preset backend-integration=simple@1 --feature-decision api-operations=read-write\n  repoatlas reference --decision api-operations=read-write --extension backend-integration=true\n\nNotes:\n  Read-only. Uses configured choices when available; flags preview overrides without saving them.\n  Use --decision for repository/template choices and --feature-decision for one named feature.\n  To persist existing-repository changes, use a supported plan/apply operation or edit .repoatlas/config.yaml, adapt affected code and run repoatlas check.\n  Use repoatlas decisions --format text to discover supported choices and extensions.\n\nSee also: repoatlas --help; repoatlas help reference\n",
      "stderr": "",
      "error": null
    },
    {
      "command": [
        "/home/vv/.nvm/versions/node/v24.22.0/bin/node",
        "/home/vv/Desktop/repoatlas-analyzer/packages/cli/bin/repoatlas.js",
        "plan",
        "--help"
      ],
      "cwd": "/home/vv/Desktop/execbook",
      "exit": 0,
      "stdout": "repoatlas plan — Review a repository or feature architecture change from a JSON request.\n\nUsage:\n  repoatlas plan <request.json> [options]\n\nArguments:\n  <request.json>  JSON object with kind and either feature-local choices or an explicit repository scope.\n\nOptions:\n  --format text|json  Output format (default: json).\n  --save PLAN.json    Explicitly save the computed plan to a new file; parent directory must exist.\n  -h, --help          Show help for this command without running it.\n\nExamples:\n  repoatlas plan change-request.json --format text\n  repoatlas plan change-request.json --save change-plan.json\n\nRequest JSON (save one object in <request.json>):\n  Add a feature using inherited choices:\n    {\n      \"kind\": \"add-feature\",\n      \"feature\": \"billing\"\n    }\n\n  Add a feature to a selected application:\n    {\n      \"kind\": \"add-feature\",\n      \"feature\": \"billing\",\n      \"scope\": {\n        \"kind\": \"application\",\n        \"applicationId\": \"renderer\"\n      }\n    }\n\n  Add a feature with a local backend-integration preset:\n    {\n      \"kind\": \"add-feature\",\n      \"feature\": \"billing\",\n      \"extensions\": {\n        \"backend-integration\": true\n      },\n      \"presets\": {\n        \"backend-integration\": {\n          \"preset\": \"advanced\",\n          \"version\": 1\n        }\n      }\n    }\n\n  Move an existing flat API file into the read boundary (use your actual paths):\n    {\n      \"kind\": \"organize-api\",\n      \"feature\": \"orders\",\n      \"decisions\": {\n        \"api-operations\": \"read-write\"\n      },\n      \"moves\": [\n        {\n          \"from\": \"src/features/orders/infrastructure/api/load.ts\",\n          \"to\": \"src/features/orders/infrastructure/api/read/load.ts\"\n        }\n      ]\n    }\n\n  Configure the TanStack Query integration for an existing feature:\n    {\n      \"kind\": \"configure-library\",\n      \"feature\": \"orders\",\n      \"decisions\": {\n        \"server-cache-library\": \"tanstack-query\"\n      }\n    }\n\n  Configure shared UI state and its React binding for an existing feature:\n    {\n      \"kind\": \"configure-state\",\n      \"feature\": \"orders\",\n      \"extensions\": {\n        \"ui-state\": true\n      },\n      \"decisions\": {\n        \"ui-state-engine\": \"react\",\n        \"ui-state-selectors\": \"directory\",\n        \"ui-hooks\": \"directory\"\n      }\n    }\n\n  Enable explicit ports for an existing feature and review its migration tasks:\n    {\n      \"kind\": \"configure-ports-and-adapters\",\n      \"feature\": \"orders\",\n      \"extensions\": {\n        \"ports-and-adapters\": true\n      }\n    }\n\n  Disable explicit ports while preserving existing files and reporting review tasks:\n    {\n      \"kind\": \"configure-ports-and-adapters\",\n      \"feature\": \"orders\",\n      \"extensions\": {\n        \"ports-and-adapters\": false\n      }\n    }\n\n  Enable split global styles for a repository and review stylesheet integration tasks:\n    {\n      \"kind\": \"configure-architecture\",\n      \"scope\": {\n        \"kind\": \"repository\"\n      },\n      \"extensions\": {\n        \"global-styles\": true\n      },\n      \"decisions\": {\n        \"global-style-organization\": \"split\"\n      }\n    }\n\n  Configure repository global state without changing feature state choices:\n    {\n      \"kind\": \"configure-state\",\n      \"scope\": {\n        \"kind\": \"repository\"\n      },\n      \"extensions\": {\n        \"global-state\": true\n      },\n      \"decisions\": {\n        \"global-state-engine\": \"react\"\n      }\n    }\n\nNotes:\n  Calculation is read-only. Requires an existing architecture in .repoatlas/config.yaml; does not load extensions or run checks.\n  Add-feature requests require an explicit application selector, even when the repository has one application. Set scope.kind=application and scope.applicationId; for example {\"kind\":\"add-feature\",\"feature\":\"billing\",\"scope\":{\"kind\":\"application\",\"applicationId\":\"renderer\"}}. Run repoatlas plan feature.request.json.\n  Supported kinds: add-feature, organize-api, configure-library, configure-state, configure-architecture, configure-ports-and-adapters, and configure-tests. Flat to read-write API migrations require explicit {from, to} moves; mixed responsibilities require a prepared code split.\n  configure-library accepts one library decision from the integration catalog and optional boolean choices for that library's prerequisite extensions. It plans configuration, required structures, and package declarations while listing source or runtime work for review.\n  Feature configure-state accepts feature state choices and UI-local ui-hooks/ui-model choices. Repository configure-state uses scope: { kind: repository } and accepts only repository global-state choices. Both forms plan required directories and configuration changes while listing consumer/lifecycle work; neither rewrites or wires existing state code.\n  configure-architecture supports exactly one existing feature's ports-and-adapters boolean or repository global-styles boolean and global-style-organization choice. The compatible configure-ports-and-adapters request accepts the same feature ports fields. These plans preserve existing source and CSS, create only required architecture files, and retain semantic migration tasks; they do not wire adapters, migrate stylesheet imports or run checks.\n  configure-tests requires scope: { kind: application, application: <id> } and accepts testing choices for that declared application. It creates missing Vitest tooling and lists dependency, script, typecheck and migration work without replacing existing configuration or running tests.\n  Other request fields: kind, feature, scope, decisions, extensions, presets, moves, policy, testing. Feature decisions/extensions/presets are local patches; a null value restores inheritance. Repository scope supports global-state configure-state and global-styles configure-architecture. organize-api accepts only backend-integration choices.\n  Use repoatlas options <feature-path> for feature choices or repoatlas options <source>/app/state for global-state choices and reasons, including before enabling global state. repoatlas decisions lists valid IDs, values, scope, dependencies and presets.\n  policy may contain rules replacements, ignores, and tools enabled flags. Policy changes need separate review and are not automatically applied.\n  Paths inside moves are relative to the repository root. Request and --save filenames are relative to the current directory. --save requires a new .json path inside the repository, outside the planned scope.\n  Inspect status, tasks, blockers and limitations even when the command succeeds. A requires-work plan can apply reviewed mechanical operations while retaining semantic tasks and skipping checks. If it has no operations, apply is unavailable. After completing manual work, run repository checks and behavior tests.\n  Next: repoatlas validate-plan change-plan.json; repoatlas apply change-plan.json --dry-run; repoatlas apply change-plan.json.\n  Plans remain review documents. Eligible plans without manual tasks, blockers or policy changes can be applied with repoatlas apply. Requires-work plans with mechanical operations apply only those operations and report that checks were not run.\n\nSee also: repoatlas --help; repoatlas help plan\n",
      "stderr": "",
      "error": null
    },
    {
      "command": [
        "/home/vv/.nvm/versions/node/v24.22.0/bin/node",
        "/home/vv/Desktop/repoatlas-analyzer/packages/cli/bin/repoatlas.js",
        "reference",
        "--format",
        "json"
      ],
      "cwd": "/home/vv/Desktop/execbook",
      "exit": 0,
      "stderr": "",
      "error": null,
      "stdoutSha256": "037a7be719026320fe26c381a157cad9ccbb1b41d679b1e8632236ec42e2c2da",
      "stdoutBytes": 11925933,
      "result": {
        "apiVersion": "repoatlas.repository-model/v1",
        "analysis": {
          "status": "not-run"
        },
        "applications": [
          {
            "id": "renderer",
            "profile": {
              "id": "react-client",
              "version": 1
            }
          },
          {
            "id": "api",
            "profile": {
              "id": "node-server",
              "version": 1
            }
          },
          {
            "id": "desktop",
            "profile": {
              "id": "node-server",
              "version": 1
            }
          },
          {
            "id": "admin-panel",
            "profile": {
              "id": "react-client",
              "version": 1
            }
          },
          {
            "id": "web",
            "profile": {
              "id": "react-client",
              "version": 1
            }
          }
        ]
      }
    },
    {
      "command": [
        "/home/vv/.nvm/versions/node/v24.22.0/bin/node",
        "/home/vv/Desktop/repoatlas-analyzer/packages/cli/bin/repoatlas.js",
        "reference",
        "--feature",
        "viewer",
        "--extension",
        "workflow-state=true",
        "--feature-decision",
        "workflow-engine=xstate",
        "--format",
        "json"
      ],
      "cwd": "/home/vv/Desktop/execbook",
      "exit": 1,
      "stdout": "",
      "stderr": "RepoAtlas failed: Repository reference uses each declared application and unit. Edit their explicit choices in the repository design instead of supplying unqualified feature overrides.\n",
      "error": null
    }
  ],
  "copyProbes": [
    {
      "command": [
        "/home/vv/.nvm/versions/node/v24.22.0/bin/node",
        "/home/vv/Desktop/repoatlas-analyzer/packages/cli/bin/repoatlas.js",
        "lint",
        "--eslint-only",
        "--fix",
        "--format",
        "json"
      ],
      "cwd": "/tmp/repoatlas-review-copy-NFBXY1",
      "exit": 1,
      "stderr": "",
      "error": null,
      "stdoutSha256": "31cf3c7ab146a60fbd43e004da93140e075c4ce9d0ba8a4d60c4f7fc054b986d",
      "stdoutBytes": 51003,
      "result": {
        "apiVersion": "repoatlas.analysis/v2",
        "command": "lint",
        "ok": false,
        "status": "error",
        "diagnostics": [],
        "errors": [
          {
            "stage": "eslint",
            "code": "unsupported-arguments",
            "message": "Workspace analysis does not support forwarded ESLint arguments: --fix. Configure scope and rule controls in .repoatlas; workspace execution supports --checks-only or --eslint-only."
          }
        ],
        "summary": {
          "problems": 0,
          "errors": 0,
          "warnings": 0,
          "info": 0
        },
        "freshness": {
          "status": "unknown",
          "fingerprint": null
        }
      }
    },
    {
      "command": [
        "/home/vv/.nvm/versions/node/v24.22.0/bin/node",
        "/home/vv/Desktop/repoatlas-analyzer/packages/cli/bin/repoatlas.js",
        "lint",
        "--eslint-only",
        "client/src/app/main.ts",
        "--format",
        "json"
      ],
      "cwd": "/tmp/repoatlas-review-copy-NFBXY1",
      "exit": 1,
      "stderr": "",
      "error": null,
      "stdoutSha256": "ca4bedcd473e5d5636fed4afb3f8a88feff5b2122cb141ccc534ebb01e2352cb",
      "stdoutBytes": 51055,
      "result": {
        "apiVersion": "repoatlas.analysis/v2",
        "command": "lint",
        "ok": false,
        "status": "error",
        "diagnostics": [],
        "errors": [
          {
            "stage": "eslint",
            "code": "unsupported-arguments",
            "message": "Workspace analysis does not support forwarded ESLint arguments: client/src/app/main.ts. Configure scope and rule controls in .repoatlas; workspace execution supports --checks-only or --eslint-only."
          }
        ],
        "summary": {
          "problems": 0,
          "errors": 0,
          "warnings": 0,
          "info": 0
        },
        "freshness": {
          "status": "unknown",
          "fingerprint": null
        }
      }
    }
  ],
  "copyConfigUnchanged": true,
  "toolInputs": [
    {
      "path": "packages/analyzer/src/infrastructure/repository/rule-application-context.js",
      "sha256": "bd56b086cc23a59e1120660c1ad5dd4d2819eec566afc055b80ecde2df8c962f"
    },
    {
      "path": "packages/analyzer/src/composition/workspace-client-analysis.js",
      "sha256": "d287ad4d8ff7d08f461ffe49a4c2d75f2f8a4179d1aa48e927db667ebf29973e"
    },
    {
      "path": "packages/analyzer/src/domain/architecture/reference.js",
      "sha256": "099bfb89e70b7ddd5633b53e636ae96d702763f1c38d94d770cce31071760515"
    },
    {
      "path": "packages/cli/src/command-catalog.js",
      "sha256": "295cb3075ba4471d18193dff81fa1832ac1abb56b299c314ddd3129b3cc116b3"
    },
    {
      "path": "packages/cli/src/commands/architecture.js",
      "sha256": "7663b3a5b3d77084364a7f0a91387fc511a775cd3e4111c44835f11067a880b1"
    }
  ],
  "inventory": {
    "inventory": [
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-05-capture-debug.md",
        "relative": "2026-11-05-capture-debug.md",
        "state": "input",
        "sha256": "164fc9122526fc87dfe5658efc244432613c68df40526f3dc0beeaeae05e7e2a",
        "size": 3619,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-05-check-cli-limitations.md",
        "relative": "2026-11-05-check-cli-limitations.md",
        "state": "input",
        "sha256": "d98d851bb0aa439a6a662d45e390776907b319516f185106ccbdd2b72daa8566",
        "size": 3961,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-05-library-ui-type-locality.md",
        "relative": "2026-11-05-library-ui-type-locality.md",
        "state": "input",
        "sha256": "436c976feaa78a70a83eff74b0e1cf2abb2230639c2dc85e31252124bd18956f",
        "size": 1868,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-05-port-type-locality-follow-up.md",
        "relative": "2026-11-05-port-type-locality-follow-up.md",
        "state": "input",
        "sha256": "327b3db117a3e78af2331cca474c3c406846032bfca85b0f1fef2b1d3676ba3f",
        "size": 14906,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-05-style-alias-fix-verification.md",
        "relative": "2026-11-05-style-alias-fix-verification.md",
        "state": "input",
        "sha256": "0f7c2df2d50cc8831ede8887a16df1471dcef5ea456f99f69e2c94229c3724ca",
        "size": 1978,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-05-theme-consistency-check.md",
        "relative": "2026-11-05-theme-consistency-check.md",
        "state": "input",
        "sha256": "d21034a7149231d51a0ee47c04dafb8d26e196f56dc915038fc592ba3502cb41",
        "size": 4028,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-05-type-organization-follow-up.md",
        "relative": "2026-11-05-type-organization-follow-up.md",
        "state": "input",
        "sha256": "7c2e1556674f1e91626055757ac41daec8fe5ede0bba02fbbd7d3014babc3433",
        "size": 15472,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-capture-controls-validation.md",
        "relative": "2026-11-06-capture-controls-validation.md",
        "state": "input",
        "sha256": "a9c9d5ead547e38db74429cf99cf7b980acc51835ce290f931de98fcabf94f67",
        "size": 7344,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-capture-hold-validation.md",
        "relative": "2026-11-06-capture-hold-validation.md",
        "state": "input",
        "sha256": "a1389a1d89fd2230254d244596c14fd6145ecf77f5f060a9e913c4ec12e89ca3",
        "size": 5035,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-i18n-type-locality-version.md",
        "relative": "2026-11-06-i18n-type-locality-version.md",
        "state": "input",
        "sha256": "490ea01a3aed1877101e78a810fd78377ebb68a3c92dec271722f76b45a68675",
        "size": 3199,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-lineup-effect-capture-validation.md",
        "relative": "2026-11-06-lineup-effect-capture-validation.md",
        "state": "input",
        "sha256": "c2f6e9b97cbb57b06a3fc89471ab806325de8e993290ef8509719723ed00853c",
        "size": 3548,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-lineup-wizard-state-validation.md",
        "relative": "2026-11-06-lineup-wizard-state-validation.md",
        "state": "input",
        "sha256": "a851969b1bbc741190694e760c66150abc8601e50ea7b2d63ebfafcde7f8049c",
        "size": 6950,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-local-library-management-ui.md",
        "relative": "2026-11-06-local-library-management-ui.md",
        "state": "input",
        "sha256": "6b8858725ff3c6e4760983c8f53022f8d70c01886406158b5563a4568e7c7bdf",
        "size": 4427,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-mouse-shortcut-defaults-validation.md",
        "relative": "2026-11-06-mouse-shortcut-defaults-validation.md",
        "state": "input",
        "sha256": "14ac1dbb7cc6f83555396d19b77411c3b4c0ccca9a8030dd28588701798109ae",
        "size": 5197,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-radar-auto-rotation-validation.md",
        "relative": "2026-11-06-radar-auto-rotation-validation.md",
        "state": "input",
        "sha256": "d8c2c71182a61dc5310ae969bb1228faf3d7a28c1ce7701ef86842eac55c483a",
        "size": 3199,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-radar-heading-performance-validation.md",
        "relative": "2026-11-06-radar-heading-performance-validation.md",
        "state": "input",
        "sha256": "1db1c174accbef1d4f96e4dc6cdf423acbe00c58c6c567765fff0fe383cb3d4a",
        "size": 3717,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-radar-orientation-validation.md",
        "relative": "2026-11-06-radar-orientation-validation.md",
        "state": "input",
        "sha256": "cb76a09d3c342150598a89994854fae2127d5adfc3257e8ae56cacc5e0850fa5",
        "size": 3243,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-reference-feature-overrides.md",
        "relative": "2026-11-06-reference-feature-overrides.md",
        "state": "input",
        "sha256": "73df7763c85996af4f3c9ab9b4985e01045ff90504b80b91b19482d9f4b11ccf",
        "size": 1771,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/2026-11-06-workspace-eslint-autofix.md",
        "relative": "2026-11-06-workspace-eslint-autofix.md",
        "state": "input",
        "sha256": "f54801613c75b78ddedd4261d7803e7c9c20444777ed7750a51f976a245309e8",
        "size": 853,
        "hashMatches": [],
        "pathMatches": []
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-10-30-dependency-audit.md",
        "relative": "archive/2026-10-30-dependency-audit.md",
        "state": "archive",
        "sha256": "a7bf5b6b6c36489e75b45ef911ff1f87c988d349e868537327aca2269f62a48b",
        "size": 732,
        "hashMatches": [
          "SRC-0010"
        ],
        "pathMatches": [
          "SRC-0010"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-10-31-global-cli-help.md",
        "relative": "archive/2026-10-31-global-cli-help.md",
        "state": "archive",
        "sha256": "86f1ff9c404fbcccd4d41749ecf09757fb226a62116b0b83d2d68f194f29362e",
        "size": 810,
        "hashMatches": [
          "SRC-0011"
        ],
        "pathMatches": [
          "SRC-0011"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-01-repoatlas-v2-workspaces.md",
        "relative": "archive/2026-11-01-repoatlas-v2-workspaces.md",
        "state": "archive",
        "sha256": "effc367290f3fd32bd05c05f7de36070b6d62b43c7b1527453f58c84122753c9",
        "size": 6647,
        "hashMatches": [
          "SRC-0012"
        ],
        "pathMatches": [
          "SRC-0012"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-add-feature-v2-planner.md",
        "relative": "archive/2026-11-02-add-feature-v2-planner.md",
        "state": "archive",
        "sha256": "cf5873a5ccccca6588e194b3781589f5f1cf5b3e5b301c71f08dda6e71591a47",
        "size": 3583,
        "hashMatches": [
          "SRC-0013"
        ],
        "pathMatches": [
          "SRC-0013"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-combo-derived-metadata-check.md",
        "relative": "archive/2026-11-02-combo-derived-metadata-check.md",
        "state": "archive",
        "sha256": "ea0c1863a091a5169760a59148cfaea471cfd7e3038b203131ef1e423a8bf39c",
        "size": 2812,
        "hashMatches": [
          "SRC-0014"
        ],
        "pathMatches": [
          "SRC-0014"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-game-language-check.md",
        "relative": "archive/2026-11-02-game-language-check.md",
        "state": "archive",
        "sha256": "cdcac6136cc3ccdb2752f78943e323e52e6e18b7a0164f7b59855fc7e1e4fa26",
        "size": 1396,
        "hashMatches": [
          "SRC-0015"
        ],
        "pathMatches": [
          "SRC-0015"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-lineup-basic-controls-check.md",
        "relative": "archive/2026-11-02-lineup-basic-controls-check.md",
        "state": "archive",
        "sha256": "c5a287807611e037d9092e9fe7660ee05eb53699002d2dff0365029a76363d47",
        "size": 1844,
        "hashMatches": [
          "SRC-0016"
        ],
        "pathMatches": [
          "SRC-0016"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-linux-device-access-check.md",
        "relative": "archive/2026-11-02-linux-device-access-check.md",
        "state": "archive",
        "sha256": "b5c98a3a98fc9a429b352028c2f82316626fe0aad8d089e56a75bdad1b3ff369",
        "size": 1778,
        "hashMatches": [
          "SRC-0017"
        ],
        "pathMatches": [
          "SRC-0017"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-location-status-hotkey-check.md",
        "relative": "archive/2026-11-02-location-status-hotkey-check.md",
        "state": "archive",
        "sha256": "c8954a60f47b3f8b7a0c1b21ae76a3ab5dbe15d400da748fa35097ac7fe86cd7",
        "size": 2210,
        "hashMatches": [
          "SRC-0018"
        ],
        "pathMatches": [
          "SRC-0018"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-mouse-buttons-check.md",
        "relative": "archive/2026-11-02-mouse-buttons-check.md",
        "state": "archive",
        "sha256": "8c3a96aaf1d1a6e1fa0a429db51319ea5be1ab11157d4094148de22cf61e68e5",
        "size": 2207,
        "hashMatches": [
          "SRC-0019"
        ],
        "pathMatches": [
          "SRC-0019"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-radar-categories-check.md",
        "relative": "archive/2026-11-02-radar-categories-check.md",
        "state": "archive",
        "sha256": "0ffe1038c006ebe45a36d64366a37bdc1d0e32b829e7138face77243c6d67c59",
        "size": 1150,
        "hashMatches": [
          "SRC-0020"
        ],
        "pathMatches": [
          "SRC-0020"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-shared-toast-check.md",
        "relative": "archive/2026-11-02-shared-toast-check.md",
        "state": "archive",
        "sha256": "bd59d3be56abbaed043df9ae8ad8dd79ab20690821bc5b88b5b729b1891bd6a2",
        "size": 1999,
        "hashMatches": [
          "SRC-0021"
        ],
        "pathMatches": [
          "SRC-0021"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-system-status-modal-check.md",
        "relative": "archive/2026-11-02-system-status-modal-check.md",
        "state": "archive",
        "sha256": "a9c7ceb5c602c3d43d3ffea5c5dfb5ad3db863827e793bc2d3ba8504816035ab",
        "size": 700,
        "hashMatches": [
          "SRC-0022"
        ],
        "pathMatches": [
          "SRC-0022"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-tactical-tags-check.md",
        "relative": "archive/2026-11-02-tactical-tags-check.md",
        "state": "archive",
        "sha256": "8b67199e64c16f817ad2eccfe5ad0cfd539ff62e4d6f0b2de73658532d098161",
        "size": 553,
        "hashMatches": [
          "SRC-0023"
        ],
        "pathMatches": [
          "SRC-0023"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-v2-feature-planner.md",
        "relative": "archive/2026-11-02-v2-feature-planner.md",
        "state": "archive",
        "sha256": "d8ec7d388878499fd8859f7e28c85b52b50a2ae9c72a28af8ebde009a4d77aaf",
        "size": 9968,
        "hashMatches": [
          "SRC-0024"
        ],
        "pathMatches": [
          "SRC-0024"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-02-workspace-eslint-fix.md",
        "relative": "archive/2026-11-02-workspace-eslint-fix.md",
        "state": "archive",
        "sha256": "7f49805bcc66f04a15cf23e6c2dac367bfb67d530553f51cdd8134ebd5032e78",
        "size": 1118,
        "hashMatches": [
          "SRC-0025"
        ],
        "pathMatches": [
          "SRC-0025"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-aim-mode-check.md",
        "relative": "archive/2026-11-03-aim-mode-check.md",
        "state": "archive",
        "sha256": "b10168dd8fb7f35752a5d7b8cd4f17f03a41fa6c7f0de03abff00ecc3093a553",
        "size": 1720,
        "hashMatches": [
          "SRC-0026"
        ],
        "pathMatches": [
          "SRC-0026"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-build-tool-dependency.md",
        "relative": "archive/2026-11-03-build-tool-dependency.md",
        "state": "archive",
        "sha256": "6e23f8d02a3f636b36eb1b5119cf92388f7b60eda80e0b080863cbeeaa5b1672",
        "size": 1333,
        "hashMatches": [
          "SRC-0027"
        ],
        "pathMatches": [
          "SRC-0027"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-electron-testing-profile.md",
        "relative": "archive/2026-11-03-electron-testing-profile.md",
        "state": "archive",
        "sha256": "3d676af804bc7520b16e86ddcb3d28fcc1ba7f1b5b5752165eab2a536cf61c6f",
        "size": 1356,
        "hashMatches": [
          "SRC-0028"
        ],
        "pathMatches": [
          "SRC-0028"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-execbook-branding-check.md",
        "relative": "archive/2026-11-03-execbook-branding-check.md",
        "state": "archive",
        "sha256": "093387078c1bacf673bcfca4aba13c8218fa8a428bf3865c2713d416181a08c7",
        "size": 1633,
        "hashMatches": [
          "SRC-0029"
        ],
        "pathMatches": [
          "SRC-0029"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-global-cli-settings.md",
        "relative": "archive/2026-11-03-global-cli-settings.md",
        "state": "archive",
        "sha256": "da04e97a27a688e2944eba5e7dc89142d5fc09e50e2e98fac4442813eed16f50",
        "size": 1210,
        "hashMatches": [
          "SRC-0030"
        ],
        "pathMatches": [
          "SRC-0030"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-library-id-tooltips.md",
        "relative": "archive/2026-11-03-library-id-tooltips.md",
        "state": "archive",
        "sha256": "e57171949270e3ee37b97ad96c61a2a126278b522459d571f2cba6ce0e29e8bf",
        "size": 1673,
        "hashMatches": [
          "SRC-0031"
        ],
        "pathMatches": [
          "SRC-0031"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-online-module-check.md",
        "relative": "archive/2026-11-03-online-module-check.md",
        "state": "archive",
        "sha256": "702d08b6ef8fe9eaf0bb54354eacfdef7a34216dd61a19b8b1737b7d4dbf4553",
        "size": 3212,
        "hashMatches": [
          "SRC-0006"
        ],
        "pathMatches": [
          "SRC-0006"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-opendb-mvp.md",
        "relative": "archive/2026-11-03-opendb-mvp.md",
        "state": "archive",
        "sha256": "a47e4e26553bf3acdcaff6a8b1d3ecb53b7fc6e94648d2918c6d5afecd746b10",
        "size": 4838,
        "hashMatches": [
          "SRC-0032"
        ],
        "pathMatches": [
          "SRC-0032"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-profile-publication-check.md",
        "relative": "archive/2026-11-03-profile-publication-check.md",
        "state": "archive",
        "sha256": "416c0d4ef5e7a325ae6a3c85d69f50c3e0a9ba6944f1f5431fcfa8c08eec5844",
        "size": 3089,
        "hashMatches": [
          "SRC-0033"
        ],
        "pathMatches": [
          "SRC-0033"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-settings-navigation-check.md",
        "relative": "archive/2026-11-03-settings-navigation-check.md",
        "state": "archive",
        "sha256": "3b4b2007be3637e07769a2ecda12d3b5f940f9337e014e3d8971a510984b0c9f",
        "size": 1599,
        "hashMatches": [
          "SRC-0007"
        ],
        "pathMatches": [
          "SRC-0007"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-social-architecture-check.md",
        "relative": "archive/2026-11-03-social-architecture-check.md",
        "state": "archive",
        "sha256": "3143b0f146973f86634fa6fb590f821e27c6f7ed8e63ce8106561367ec4e7ac5",
        "size": 3851,
        "hashMatches": [
          "SRC-0034"
        ],
        "pathMatches": [
          "SRC-0034"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-unmanaged-electron-typecheck.md",
        "relative": "archive/2026-11-03-unmanaged-electron-typecheck.md",
        "state": "archive",
        "sha256": "efcadfbfe24c0088aee37e796e3ef2fc711d989c6d2e0bac3649a84006d35728",
        "size": 1850,
        "hashMatches": [
          "SRC-0035"
        ],
        "pathMatches": [
          "SRC-0035"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-03-unregistered-eslint-diagnostics.md",
        "relative": "archive/2026-11-03-unregistered-eslint-diagnostics.md",
        "state": "archive",
        "sha256": "479704e8bcc5d8f1a4900635c85a936291e6aad604a343b3d08d0e03c5b8dca5",
        "size": 1314,
        "hashMatches": [
          "SRC-0036"
        ],
        "pathMatches": [
          "SRC-0036"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-calibration.json",
        "relative": "archive/2026-11-04-calibration.json",
        "state": "archive",
        "sha256": "453c21ad012577d87a920f03dea21e6efe595ea2e10ad09b81ab903760a5ab7f",
        "size": 2240,
        "hashMatches": [
          "SRC-0044"
        ],
        "pathMatches": [
          "SRC-0044"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-combo-minimum.md",
        "relative": "archive/2026-11-04-combo-minimum.md",
        "state": "archive",
        "sha256": "4c0d7cf5ca1d395f10bc44c78da8fac2eeeea1512914f6bcf3fa6b3a66bd256f",
        "size": 1292,
        "hashMatches": [
          "SRC-0045"
        ],
        "pathMatches": [
          "SRC-0045"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-content-provenance.md",
        "relative": "archive/2026-11-04-content-provenance.md",
        "state": "archive",
        "sha256": "745bcf3b57ab19f8b1e4857de42951cbb7d0fe71a443ea2eb30812db4734a350",
        "size": 2751,
        "hashMatches": [
          "SRC-0046"
        ],
        "pathMatches": [
          "SRC-0046"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-cs2-map-datasets.md",
        "relative": "archive/2026-11-04-cs2-map-datasets.md",
        "state": "archive",
        "sha256": "0507e48c7c34103e321ab664b1d97468aa31c068a9cddc5da9927224d29b8838",
        "size": 3981,
        "hashMatches": [
          "SRC-0047"
        ],
        "pathMatches": [
          "SRC-0047"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-import-aliases.md",
        "relative": "archive/2026-11-04-import-aliases.md",
        "state": "archive",
        "sha256": "4a1a3e53b23a9ac467a6f9d545addec794d79fb1b59ab04188b43e58e259b91c",
        "size": 6067,
        "hashMatches": [
          "SRC-0008"
        ],
        "pathMatches": [
          "SRC-0008"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-map-geography.md",
        "relative": "archive/2026-11-04-map-geography.md",
        "state": "archive",
        "sha256": "7b1aff890a0b248540bc5bd780531cdf86c6f0eabaa37dc933b71eb9b8f842e0",
        "size": 2231,
        "hashMatches": [
          "SRC-0048"
        ],
        "pathMatches": [
          "SRC-0048"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-maps-and-locations.md",
        "relative": "archive/2026-11-04-maps-and-locations.md",
        "state": "archive",
        "sha256": "b7d426a446eaadc44387f4012cda92987858179453450dc8ff3e0e4450f73c90",
        "size": 8565,
        "hashMatches": [
          "SRC-0063"
        ],
        "pathMatches": [
          "SRC-0063"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-nuke-floors.json",
        "relative": "archive/2026-11-04-nuke-floors.json",
        "state": "archive",
        "sha256": "7b7b239765d110fe5e2c4f6484c759ee51ed84777b651f1d470660af92139d21",
        "size": 3072,
        "hashMatches": [
          "SRC-0049"
        ],
        "pathMatches": [
          "SRC-0049"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-ocr-reliability.json",
        "relative": "archive/2026-11-04-ocr-reliability.json",
        "state": "archive",
        "sha256": "e6c19b29d9fbe89478ade1a4e9279d2afd4bff5de44e2bde0967dff60f2e688f",
        "size": 1464,
        "hashMatches": [
          "SRC-0050"
        ],
        "pathMatches": [
          "SRC-0050"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-product-boundaries.md",
        "relative": "archive/2026-11-04-product-boundaries.md",
        "state": "archive",
        "sha256": "bc58407c4648780eea7abf15c8960f0e85ea79925d9aaa17f780bdbc247c0e32",
        "size": 4153,
        "hashMatches": [
          "SRC-0042"
        ],
        "pathMatches": [
          "SRC-0042"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-product-restructuring.md",
        "relative": "archive/2026-11-04-product-restructuring.md",
        "state": "archive",
        "sha256": "10204dc772c3811e2d9d450398d78d410de8f0e5b71411660bd2b2b988b1f5cb",
        "size": 4796,
        "hashMatches": [
          "SRC-0051"
        ],
        "pathMatches": [
          "SRC-0051"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-radar-localization.md",
        "relative": "archive/2026-11-04-radar-localization.md",
        "state": "archive",
        "sha256": "7653f0737ce4f6aab55c99dc7c94a9197b6519994539167fea16235dee20c78c",
        "size": 3765,
        "hashMatches": [
          "SRC-0052"
        ],
        "pathMatches": [
          "SRC-0052"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-server-administration.md",
        "relative": "archive/2026-11-04-server-administration.md",
        "state": "archive",
        "sha256": "70f8ccadc2c1559f1d36808eb35b145d70f0d3f132daec144f9154ea7ce9eca5",
        "size": 4611,
        "hashMatches": [
          "SRC-0009"
        ],
        "pathMatches": [
          "SRC-0009"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-shared-analysis-diagnostics.md",
        "relative": "archive/2026-11-04-shared-analysis-diagnostics.md",
        "state": "archive",
        "sha256": "6ade17ed14976a20b944858359a92d9e11f90e944e14a87471ce042a5732a1a3",
        "size": 2750,
        "hashMatches": [
          "SRC-0053"
        ],
        "pathMatches": [
          "SRC-0053"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-04-tactical-map.md",
        "relative": "archive/2026-11-04-tactical-map.md",
        "state": "archive",
        "sha256": "51c7ac6248d4bc0f08bf53422aad37e9dbe38a0f79235c4706661e12531702c8",
        "size": 2252,
        "hashMatches": [
          "SRC-0062"
        ],
        "pathMatches": [
          "SRC-0062"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/2026-11-05-package-state-decisions.md",
        "relative": "archive/2026-11-05-package-state-decisions.md",
        "state": "archive",
        "sha256": "32a6ac13690928e0c79062d6161c88f1b23420618817082c581a72459a3be664",
        "size": 2771,
        "hashMatches": [
          "SRC-0064"
        ],
        "pathMatches": [
          "SRC-0064"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/map-editor-plan-v2.md",
        "relative": "archive/map-editor-plan-v2.md",
        "state": "archive",
        "sha256": "8429f20f8c7b37865b45d069a01f6c4e3bfc1b3ef51dc04d7ec7ebf142a5579b",
        "size": 1000,
        "hashMatches": [
          "SRC-0054"
        ],
        "pathMatches": [
          "SRC-0054"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/repoatlas-inactive-conditions.patch",
        "relative": "archive/repoatlas-inactive-conditions.patch",
        "state": "archive",
        "sha256": "0f15a9cc151f50c5a4fe2cb9ca15cdc288771001dd9afa82a1dc5c05d60ec6e9",
        "size": 1412,
        "hashMatches": [
          "SRC-0037"
        ],
        "pathMatches": [
          "SRC-0037"
        ]
      },
      {
        "repo": "execbook",
        "root": "/home/vv/Desktop/execbook",
        "reports": "/home/vv/Desktop/execbook/.repoatlas/reports",
        "archive": "/home/vv/Desktop/execbook/.repoatlas/reports/archive",
        "path": "/home/vv/Desktop/execbook/.repoatlas/reports/archive/repoatlas-workspace-fixes.patch",
        "relative": "archive/repoatlas-workspace-fixes.patch",
        "state": "archive",
        "sha256": "a3814832a5a2858df11398a9206ca609ab454d1ed9669b9d23c398eeeefc35c6",
        "size": 7602,
        "hashMatches": [
          "SRC-0038"
        ],
        "pathMatches": [
          "SRC-0038"
        ]
      }
    ],
    "issues": []
  },
  "reproductionScript": "import fs from 'node:fs';\nimport path from 'node:path';\nimport os from 'node:os';\nimport crypto from 'node:crypto';\nimport { spawnSync } from 'node:child_process';\nimport { createRequire } from 'node:module';\nimport { pathToFileURL } from 'node:url';\n\nconst repository = '/home/vv/Desktop/repoatlas-analyzer';\nconst consumer = '/home/vv/Desktop/execbook';\nconst sha = (data) => crypto.createHash('sha256').update(data).digest('hex');\nconst run = (cmd, args, cwd) => {\n  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });\n  return { command: [cmd, ...args], cwd, exit: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error?.message ?? null };\n};\nconst git = (cwd) => ({ revision: run('git', ['rev-parse', 'HEAD'], cwd).stdout.trim(), dirty: run('git', ['status', '--porcelain=v1'], cwd).stdout });\nconst require = createRequire(`${consumer}/package.json`);\nconst analyzerRoot = fs.realpathSync(`${consumer}/node_modules/@repoatlas/analyzer`);\nconst cli = fs.realpathSync(`${consumer}/node_modules/.bin/repoatlas`);\nconst { loadConfig } = await import(pathToFileURL(`${analyzerRoot}/src/public/config.js`));\nconst { ruleApplicationReferences } = await import(pathToFileURL(`${analyzerRoot}/src/infrastructure/repository/rule-application-context.js`));\nconst invoke = (model) => {\n  try { const refs = ruleApplicationReferences(model); return { status: 'success', count: refs.length, owners: [...new Set(refs.map(x => x.applicationId))] }; }\n  catch (error) { return { status: 'error', name: error.name, message: error.message, stack: error.stack }; }\n};\nconst configPath = `${consumer}/.repoatlas/config.yaml`;\nconst configHash = sha(fs.readFileSync(configPath));\nconst loaded = loadConfig(consumer);\nconst model = loaded.model ?? loaded;\nconst minimalClient = { id: 'client', profile: { id: 'react-client' }, architecture: { profile: 'feature-layered', version: 2 }, paths: { source: 'client/src', units: 'client/src/features', tests: 'client/tests' }, units: [{ id: 'orders' }] };\nconst minimalServer = { id: 'api', profile: { id: 'node-server' }, architecture: { profile: 'module-layered', version: 1 } };\nconst out = {\n  date: '2026-11-06', scope: 'Read-only helper and CLI probes; mutating arguments run only on a disposable copy. No full analysis, application tests, package publication or fixes.',\n  node: process.version, npm: run('npm', ['--version'], repository).stdout.trim(),\n  upstream: git(repository), consumer: git(consumer), cli, analyzerRoot,\n  analyzerEntry: require.resolve('@repoatlas/analyzer'),\n  config: { path: configPath, sha256Before: configHash, loadSucceeded: true, applications: model.applications.map(a => ({ id: a.id, profile: a.profile, architecture: { profile: a.architecture?.profile, version: a.architecture?.version } })) },\n  helper: { minimalInputs: { minimalClient, minimalServer }, clientsOnly: invoke({ applications: [minimalClient] }), mixed: invoke({ applications: [minimalClient, minimalServer] }), serverOnly: invoke({ applications: [minimalServer] }), actualModel: invoke(loaded), perApplication: model.applications.map(a => ({ id: a.id, result: invoke({ ...model, applications: [a] }) })) },\n  cliCommands: [],\n};\nfor (const args of [ ['lint', '--help'], ['reference', '--help'], ['plan', '--help'], ['reference', '--format', 'json'], ['reference', '--feature', 'viewer', '--extension', 'workflow-state=true', '--feature-decision', 'workflow-engine=xstate', '--format', 'json'] ]) {\n  out.cliCommands.push(run(process.execPath, [cli, ...args], consumer));\n}\nconst copy = fs.mkdtempSync(path.join(os.tmpdir(), 'repoatlas-review-copy-'));\ntry {\n  fs.mkdirSync(`${copy}/.repoatlas`);\n  fs.copyFileSync(configPath, `${copy}/.repoatlas/config.yaml`);\n  fs.copyFileSync(`${consumer}/package.json`, `${copy}/package.json`);\n  const before = sha(fs.readFileSync(`${copy}/.repoatlas/config.yaml`));\n  out.copyProbes = [ ['lint', '--eslint-only', '--fix', '--format', 'json'], ['lint', '--eslint-only', 'client/src/app/main.ts', '--format', 'json'] ].map(args => run(process.execPath, [cli, ...args], copy));\n  out.copyConfigUnchanged = before === sha(fs.readFileSync(`${copy}/.repoatlas/config.yaml`));\n} finally { fs.rmSync(copy, { recursive: true, force: true }); }\nout.config.sha256After = sha(fs.readFileSync(configPath));\nout.toolInputs = ['packages/analyzer/src/infrastructure/repository/rule-application-context.js', 'packages/analyzer/src/composition/workspace-client-analysis.js', 'packages/analyzer/src/domain/architecture/reference.js', 'packages/cli/src/command-catalog.js', 'packages/cli/src/commands/architecture.js'].map(p => ({ path: p, sha256: sha(fs.readFileSync(`${repository}/${p}`)) }));\nout.inventory = JSON.parse(fs.readFileSync('/tmp/repoatlas-review-inventory.json', 'utf8'));\nout.reproductionScript = fs.readFileSync('/tmp/repoatlas-review-probe.mjs', 'utf8');\nfs.writeFileSync('/tmp/repoatlas-review-verification.json', JSON.stringify(out, null, 2) + '\\n');\nconsole.log(JSON.stringify({ helper: out.helper, cli: out.cliCommands.map(r => ({ args: r.command.slice(2), exit: r.exit, error: r.stderr.slice(0, 500) })), copy: out.copyProbes, configUnchanged: out.config.sha256Before === out.config.sha256After }, null, 2));\n",
  "serialization": "JSON stdout is reduced to listed result fields; stdout hash/size refer to the original bytes, which are not retained. Text help/error output is retained. No omitted JSON field is claimed as verified.",
  "aliasProbe": {
    "date": "2026-11-06",
    "scope": "Direct read-only resolveModuleSpecifier, not STYLE/IMPORT/ports acceptance",
    "input": {
      "cwd": "/home/vv/Desktop/execbook",
      "importerPath": "/home/vv/Desktop/execbook/admin-panel/src/app/main.tsx",
      "settings": {
        "root": "/home/vv/Desktop/execbook",
        "repositoryRoot": "/home/vv/Desktop/execbook",
        "alias": "@client/src",
        "paths": {
          "source": "client/src"
        }
      }
    },
    "result": {
      "valid": {
        "kind": "alias",
        "cleanSpecifier": "@admin-panel/src/shared/ui/styles/globals.css",
        "target": "/home/vv/Desktop/execbook/admin-panel/src/shared/ui/styles/globals.css",
        "unresolved": "/home/vv/Desktop/execbook/admin-panel/src/shared/ui/styles/globals.css",
        "aliasSource": "typescript-paths"
      },
      "negative": null
    },
    "inputHashes": [
      {
        "path": "/home/vv/Desktop/execbook/admin-panel/tsconfig.json",
        "sha256": "4fed9570c09d518496cc010f0e73803ba719c4069b2b5cb07cf066ff2dc01646"
      },
      {
        "path": "/home/vv/Desktop/execbook/admin-panel/src/shared/ui/styles/globals.css",
        "sha256": "25427244ad9f0333f51a53b5aeb03a2521962fb3c7871d39b1febe5f96614abf"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/typescript-paths.js",
        "sha256": "94a8bd2e6812bac0795ca7d1edb06ae1dda12a148256a2c1fe81efa8eff3f990"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/module-specifier-resolver.js",
        "sha256": "40743d87e990f1464b32d8df9015db235ba814c7048dddca5961a5739893a2ea"
      }
    ]
  },
  "implementationInputs": {
    "algorithm": "SHA-256 of UTF-8 JSON file list (sort_keys=True, separators=comma/colon)",
    "files": [
      {
        "path": "packages/analyzer/package.json",
        "sha256": "7b5db98f586c94462706965b2826cbd430b84e345154281d46b59ec971b6f51b"
      },
      {
        "path": "packages/analyzer/src/application/analysis/analyze-repository.js",
        "sha256": "cb08831296ab6ee0c413b3656e8de71616f86b3c29c6ca1cc269a7066d09b27a"
      },
      {
        "path": "packages/analyzer/src/application/analysis/analyze-workspace.js",
        "sha256": "021aefb974d49350ee651a9fde9082de78891115e3bed5d26cd0d1179be62714"
      },
      {
        "path": "packages/analyzer/src/application/analysis/configuration-scope.js",
        "sha256": "ef8fbf4710118adc772a88bffdfdd18802811889294e2ed23efb9ea3e2af0994"
      },
      {
        "path": "packages/analyzer/src/application/analysis/execution-evidence.js",
        "sha256": "ff4f6cdc05f3def5ffe7c8a1d94ecbc9c7c5317ad6598f1c1a803af6a09ec507"
      },
      {
        "path": "packages/analyzer/src/application/analysis/stage-result.js",
        "sha256": "4e3b088b8063d12ab9ee981c43d5e9f768a6fae4dc567011f9eab6a15f1aebd3"
      },
      {
        "path": "packages/analyzer/src/application/analysis/stages.js",
        "sha256": "ebf334eafc6a23a7d74a2f6ac40948c9e28a691fc644d344b665b73302bf7b79"
      },
      {
        "path": "packages/analyzer/src/application/changes/change-comparison.js",
        "sha256": "a4678ab0535b7327cc4751f29a0d316dcc05f6b19178277e4d51e7b0de6ad5f8"
      },
      {
        "path": "packages/analyzer/src/application/changes/change-execution-policy.js",
        "sha256": "5ca550cb6ffb77017c0df3bbadebca74f5114311abee4ccce52b0a19d14476e9"
      },
      {
        "path": "packages/analyzer/src/application/changes/compare-architecture-contracts.js",
        "sha256": "fc11442cdf404eec3cc8cbe1a886d5b554a85fe60184863053cf8a34840ccd22"
      },
      {
        "path": "packages/analyzer/src/application/changes/contract-transition.js",
        "sha256": "8663a9c4f39650a96ebfe3651373a5ff0719ded555adabde1f9fb883269ede3e"
      },
      {
        "path": "packages/analyzer/src/application/changes/execute-change-plan.js",
        "sha256": "9c2af87ff9e966a802bc5f5eff70146b208d8aa5886d7faccb71cc04dab5e5bc"
      },
      {
        "path": "packages/analyzer/src/application/changes/monorepo-execution-policy.js",
        "sha256": "8b8647c4513aa1163d6dbb68eaa9a63fc2b9049c93ca2f8222a594b500a24cf6"
      },
      {
        "path": "packages/analyzer/src/application/changes/monorepo-plan.js",
        "sha256": "93d3ba17b059b2ae0aebf67abbd73cd588b37ec36129403b53c27b481485a136"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-api-migration.js",
        "sha256": "e3180ab65753aca040f103da78907c9427e77363df4b9bd89254b5d35e25ead9"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-application-architecture-change.js",
        "sha256": "a8ddad70e4c35456c1893892a27125e9a34f5932d1c68c974e0524f245174e0d"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-application-feature.js",
        "sha256": "9e7bd9358e017b77e844ac78d3313213a266937967f3da05534c2d0b8d6cc5e8"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-client-testing.js",
        "sha256": "b7f25dd6407aada1a7f6996a7cc7950638b93165136a34a4e089409f44b5452c"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-feature-operations.js",
        "sha256": "975e2d29fc66b6debb0db3c3194cfa81b127efe8b2536bac2f9e8c3b9b0cc2c0"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-library-integration.js",
        "sha256": "0bcabbd5745eb5b7dabdbe4decbf9e7eeeddf0a0ab99efdfb1fefd24c4275a67"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-monorepo-additions.js",
        "sha256": "b71c35dacb825046918902ae87079fc4c557d6e01834a5d4a3531e34b0c9e2c9"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-monorepo-contract.js",
        "sha256": "8704bad27610d3033cbe46a94cd018c3a24cdd908b73d5b30827081a963482aa"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-monorepo-migration.js",
        "sha256": "e59dcd1de8d452557f7bf3ac1a9982633d6591f979b18264b7dedb0392a999c1"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-monorepo-testing.js",
        "sha256": "5f6df90ccfaea2a33ebe02bcfb401c7cbd049b75dddf25c70c1ec874e13d3c2e"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-package-creation.js",
        "sha256": "73d639feeb095e63ea53a4ba9dcfd54681c95ab111c991b6e6649e418c5bf4a0"
      },
      {
        "path": "packages/analyzer/src/application/changes/plan-repository-change.js",
        "sha256": "bd7efe021dd2abdd2159aee36f289f10ebfe40d5f026acb130a1c51ba30a5d5d"
      },
      {
        "path": "packages/analyzer/src/application/changes/preview-architecture-decision.js",
        "sha256": "292ac86a7a34a3debb259af27484617495b4f73a7c1160f8a001ce6783c3bcf3"
      },
      {
        "path": "packages/analyzer/src/application/changes/propose-workspace-adoption.js",
        "sha256": "9166f1d8c80f048aa880441de99b57fd8876497b590a760420b5728664b68f9f"
      },
      {
        "path": "packages/analyzer/src/application/changes/rename-owner-documents.js",
        "sha256": "83f33890bdeebea1fd428e9145652a7c42fb8d249ab1018d61ed045a1d46fdcf"
      },
      {
        "path": "packages/analyzer/src/application/changes/state-change-tasks.js",
        "sha256": "f3ab30704bf052e8fdfb2c5220e3ce17e392b03a53c997abd819d045c99c5e94"
      },
      {
        "path": "packages/analyzer/src/application/inspection/inspect-repository-path.js",
        "sha256": "869c382091e6875df2cf4adeb717bf02f22ea136ad4cc641011d469d02a3881d"
      },
      {
        "path": "packages/analyzer/src/application/seed/repository-seed-project.js",
        "sha256": "279e8f42b30a6c030a3c0cb50f0081fabdc4b96b5d890cac6e6d546ae8b62830"
      },
      {
        "path": "packages/analyzer/src/application/seed/seed-plan.js",
        "sha256": "97cc63a19bae2398f8476e52af970ea1d1de546efd1b20c604162af76e0754b8"
      },
      {
        "path": "packages/analyzer/src/application/seed/seed-presets.js",
        "sha256": "36f007516f1fc4e54b9cec1230671e12e3ffc5a9a5fbe9dc657b41b2a56af731"
      },
      {
        "path": "packages/analyzer/src/application/seed/seed-project.js",
        "sha256": "38ee9f5b11430be8bfd4aae508dc68ddaca5b0c91c9481f1ed3227e8d4cc6a6b"
      },
      {
        "path": "packages/analyzer/src/application/seed/server-seed-project.js",
        "sha256": "8fa11d06d96e5a8651f72808dd6279ad18e50087dd7dee44f17d268c49c81682"
      },
      {
        "path": "packages/analyzer/src/application/seed/system-seed-project.js",
        "sha256": "a6e8f664bdabe917e186f55bd1c54f3cb06679c0cae1f2914924b804d687ccd9"
      },
      {
        "path": "packages/analyzer/src/composition/analysis-api.js",
        "sha256": "01c8db510a0d723f75f187c6bbc6cae4bac6c5dd17c021b1264a89a7163da69d"
      },
      {
        "path": "packages/analyzer/src/composition/analysis.js",
        "sha256": "44af053a6826cf579e25e6f4eb54d454a3fd38cd37281b39c0c082265324d236"
      },
      {
        "path": "packages/analyzer/src/composition/apply-repository-change.js",
        "sha256": "bbff0af41978b92b9b4147cdae26b91991fd4440ea61e6c62930ca4e53ffb5d9"
      },
      {
        "path": "packages/analyzer/src/composition/architecture.js",
        "sha256": "27d72c0d82357cab14886394e73b87ca11b0653492d48c3d8d4b6b7e533ac573"
      },
      {
        "path": "packages/analyzer/src/composition/change-execution.js",
        "sha256": "4c94f156f63e2afb83387ec151cc766653983f6b0d8322117f53b3c862819f88"
      },
      {
        "path": "packages/analyzer/src/composition/change-planning.js",
        "sha256": "6fa531ae2bf362548a7b575871d3a2aa76bab0d1314f3a92ef7435659f3b0974"
      },
      {
        "path": "packages/analyzer/src/composition/decision-preview.js",
        "sha256": "e5403b60621b572f4e51c99cc94d71c341387efcd3930ee200f1058035316f45"
      },
      {
        "path": "packages/analyzer/src/composition/inspection.js",
        "sha256": "5117f5ed2a68f1decb2f50dc55dc1817865770c6916fb8d273cdb88e8d58c3b2"
      },
      {
        "path": "packages/analyzer/src/composition/monorepo-change-observation.js",
        "sha256": "45158fcec96716f7dee83da9757e04ac5fe02bb10a70f5c9936d96e46d80a447"
      },
      {
        "path": "packages/analyzer/src/composition/policy-effects.js",
        "sha256": "be44c847a990a4e3aa7a27d032d9642bd0994143d9d177b06faeb2d975ab92bc"
      },
      {
        "path": "packages/analyzer/src/composition/repository-model.js",
        "sha256": "b929121bb633256c1ca5032a275f3c45e1a06fc7551bdfb527b67d5c8743fd73"
      },
      {
        "path": "packages/analyzer/src/composition/repository-review.js",
        "sha256": "58803304dad2921bb3ba08c59e1d20de59f96cf2ed18bdb1dc1b8472cefe8d0a"
      },
      {
        "path": "packages/analyzer/src/composition/repository-seed.js",
        "sha256": "3538508c626c15660b3860c67176c706d508377038637e2f40607a11446cedf3"
      },
      {
        "path": "packages/analyzer/src/composition/rule-applications.js",
        "sha256": "fd88bfd144f7347dbce37c74795b37745cd6a73d0c2bca2c097884766574e8c5"
      },
      {
        "path": "packages/analyzer/src/composition/seed-workspace.js",
        "sha256": "b435d793db0188e836baca0063aedebc6dd13c260ad6002fbef122dd4e5f21c2"
      },
      {
        "path": "packages/analyzer/src/composition/server-seed.js",
        "sha256": "224022fd8ab5892ced843b0044afc1618645b4dc43730d4e455f04dec9ed3121"
      },
      {
        "path": "packages/analyzer/src/composition/system-rule-applications.js",
        "sha256": "c774132898bc93fb3b78b57ab4e151d3bcb5fbb0cc3e8bd4288eb5678d4acacd"
      },
      {
        "path": "packages/analyzer/src/composition/system-seed.js",
        "sha256": "a0dad07f58de9a065ddb6f0882c54e750c8f29c81da8ab047284152d28437926"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-adoption.js",
        "sha256": "4505c8a052eae214fa88159bed005ac7cabf8ac4b593ea631d9b088eabcc52b0"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-analysis.js",
        "sha256": "66c73e24b5f4f6b0f0bea6a59baaa4b90f8cdd6b1f466b7b4c4d24f38df34713"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-client-analysis.js",
        "sha256": "d287ad4d8ff7d08f461ffe49a4c2d75f2f8a4179d1aa48e927db667ebf29973e"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-extension-checks.js",
        "sha256": "40032fc1a353bf821918cdae455699ca41c4b542a5b07f33bdee971ac8dcd908"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-package-analysis.js",
        "sha256": "63901b49ac5c7ec4032254dba6204353df6522aebb02c498661f27b25fe04666"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-provider-worker.js",
        "sha256": "2e2ec4cf0f0e8738dedfcc1511c026309555de8b22d4410149393b461116ba50"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-server-analysis.js",
        "sha256": "3ddf7f1fc597b5bf578c38b1960b427e6af7a6b82c7629dcfe8e005e5f80e880"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-system-analysis.js",
        "sha256": "61c38cd61afe6e45936db96f1da59da303e4b227c378119e51e6e58ff1ba24c6"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-tools.js",
        "sha256": "a075c98db5e82654f1a45aee47e7c39afa205723d4aa656fce99392740d60fc0"
      },
      {
        "path": "packages/analyzer/src/composition/workspace-type-locality.js",
        "sha256": "76440b231282d997ba8bd9595a653dd3eae1bed6df329fa69e682e4cc4e05fed"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/analysis-evidence.js",
        "sha256": "017381cf18a3e489744551be22c25713ca3973b1668168a7c925bbdef05f7ab9"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/analysis-scope.js",
        "sha256": "e063759742786528874d1cd63835e90f2dd03d3294989ab7389c18577e971c45"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/application-catalog.json",
        "sha256": "3f3986e647f94bcc9546fb75088f0c43a964c159fe867f89a9cdb606d775c2f1"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/applications.js",
        "sha256": "841252da5c65014950e24989f63c5fcee4a3115ff53c0a0e868b45d1d683371c"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/boundaries.js",
        "sha256": "1aedcd17ed118139334e12e175556bd1cd53c19049719fdae9338efba99690f5"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/canonical-json.js",
        "sha256": "42b86df0122d0f2683c8ca7e9fa2b0cc364a0f2bc913a566753ff6e7f96bc5ff"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/change-capabilities.js",
        "sha256": "933204e66e41c326ee65c542d31f5cf148973f4d05a9e44c4e128b802b8f0645"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/change-comparison.js",
        "sha256": "a7b48de66b0bea88785ec9be094e5fda2e58decbc859f37cfa2354ef3b07c8b2"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/client-testing-catalog.json",
        "sha256": "0859234e93827605d227b4f96c8e16e9eba35ab7fdbc87949b9ac8d8d1977f29"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/client-testing.js",
        "sha256": "09dd55e6b0bc510150dc2a1648de9fc3b7685b810a808f7f437d98b9fbe39df7"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/compose-reference.js",
        "sha256": "cc6324ae209243364abd1451990d0405ee0c566d53683dfa984fd389cae5a2c2"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/control-coverage.js",
        "sha256": "0b0a063c4aa92a06989d11ff1b246ce56d42b1f7e8cfeaff23f3dfa4404216ad"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/core-boundary-contract.js",
        "sha256": "a1d6d18164843e2764d8d7b761bf8b7756cd9dbee26a655362f017320ac90b27"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/decision-catalog.json",
        "sha256": "72cee600feb2a38c770d41b6abd5d429a8816d73e1930c1fef84b6de1166290a"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/decision-options.js",
        "sha256": "4e7b07ce11ed79334515f5623c1a49356316a8fe126a6f0e9bc9ce66d11abda9"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/decision-preview.js",
        "sha256": "08353eccf1ccd5c9b9518cf6d7eef24584ee1afcd87b7621d653153870d4614e"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/decision-skeleton.json",
        "sha256": "fcce6cc9f5acd20321dd95e93230bf599ded5e1caa6990cdf13775991405bb8e"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/decisions.js",
        "sha256": "8a9e389fccb01b537fec04f53b94b03fdda88e437dd4ca87bad3c26e2ccd4fdb"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/declaration-validation.js",
        "sha256": "9153ecaa1d61a2f7ef6912fcd7dbb7b0cddc2bb9492e9bdcaa0c55f146dc83bc"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/explicit-architecture.js",
        "sha256": "1bd583ecd9f463004e77b71ce1794a40d908c0f839a3664a8d634f530e6573b6"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/explicit-port-contract.js",
        "sha256": "fe30a3f0209cc4a1750d3c028e9453106bf0e834de692a8d5268db9c17a948e5"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/external-package-contract.js",
        "sha256": "4f9b58f05fbb23c677c00e7e722a0e5a7ccbf4c311a4148039142b8733c8318f"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/fastify-config.js",
        "sha256": "40591cbdde86a9b7e8c0b2e6bde98abb3c1971a4b2152f304515af427404c84f"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/fastify-contract.js",
        "sha256": "c316a4e16b52bcfe643b5cae44ad0514bbe6a44a76582f1d350d1204c6318b67"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/feature-import-policy.js",
        "sha256": "a5e5fdafeb38ac2ddbb5c4a81f9369a6db50cae1534b77c09b155c8e4049f042"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/feature-name.js",
        "sha256": "376400f51126fad5f95653cc4a74f950b1daa798f372a40fae235d43883c098c"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/generated-external-packages.js",
        "sha256": "10b9b852b5a0d811b0a8d23ed7792ae6c66e30a2695d69b67b69c942915293c2"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/import-boundary-catalog.json",
        "sha256": "4191b4851359b4addf6964398b3a06513d635c39bba08ed46c23ce4caf4a8409"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/import-boundary-policies.js",
        "sha256": "f90524ad1a0e2e840255ac20886030244608922526460bad32d8920ddf13aa9a"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/import-model.js",
        "sha256": "5b228005612e199fd4cc0801b662394b25c7b5711368405a2df2c1a12fcb30b9"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/import-projection.js",
        "sha256": "9895a6e2c314bf41a28af7924ed4c0387bafb65eb1f6e9414e7bf127bbde3532"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/injected-operation-example.js",
        "sha256": "71499a37e3eebfd38bc746eb5afc70467a6c3e47855c9e930c1c773dd6c453f7"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/library-integration-catalog.json",
        "sha256": "ecd046689a5b7bc143fd2774a67b9d6ddac38c7ed18ee53c5d0ac95e7a431457"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/library-integrations.js",
        "sha256": "10d50e1f30f1126840327e31a6afafd58d614bbb3f6b8c40df20ac8e34ffe027"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/node-inspection.js",
        "sha256": "d09c1e7eccfbaec10bfbb2a0a6f5250627ccb74384164f62c9992cd3badab565"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/package-blueprints.js",
        "sha256": "d8ce55b767dddb456e3f09fa8470c10515d37053ee8c4b6842404cef98da56e6"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/package-contract-graph.js",
        "sha256": "37513152954937fbb2d6804b04f3bbf589a0431fc648ff20f7adf984f2d01046"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/package-contract.js",
        "sha256": "e28b1e24313c48e235b9dbefa6ace31ca91c8115f7166693ec1878455e4608f4"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/package-inspection.js",
        "sha256": "bf1e21093ce883ee9927200b6f27ede102228a41dbccde9e09e90671f60dc1a4"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/policy-comparison.js",
        "sha256": "d32917e4256b56b68fedc62a1437c4ec2d8ae14cbdb6b59078de04e32181a914"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/policy-contract.js",
        "sha256": "ee868cabf98bd2df93a1fdbbc8170062bb28e0e6173ab4eed5489635681bf93a"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/policy-effect-definitions.js",
        "sha256": "568cafb61c4471bff26f1fa0e2db860eccfae3d50d8039a2d4996bbae7d723de"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/policy-effect-metadata.js",
        "sha256": "65487bce17b4e5636365d067e6ff0fdcc7d7c20b33bfc59951d0598341a39df6"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/policy-effect-overlap.js",
        "sha256": "850a3a4bc15dc70d160c9fbefaf4a35e8a72d03f7c288ca74ad1090f7c2bff67"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/policy-model.js",
        "sha256": "ea385f2d49a517c055e3cdab7652ad3dc990e9553ce96ef7d0ce5e6d1c0f3c9e"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/policy-projection.js",
        "sha256": "aa7889dd810c110369e954b8148e2bd82d40d8f5caf27f4d826731f12564b1fd"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/port-adapter-contract.js",
        "sha256": "751b3bb684ab66242d362f0e6a02fa98c3216de704f532fcc55845dd16328e4b"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/port-adapter-relations.js",
        "sha256": "acf0e20663549745c8a3ef6bbc4e98ccb130c7b903f69149df1ff84299f654d4"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/presets.js",
        "sha256": "5a5137b91f897d4a17c44d32376384ff3a589e0598858b786d31ab8ff3299226"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/provider-compatibility.js",
        "sha256": "cf1bd62a5c5fe61aabbcd17d7589f1b3f68ba3dba9078b3f5bdf282c1f700858"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/query-example.js",
        "sha256": "c091a47f6336678a054836a55d2e19726d8e48b9c4acf08f34d9d17779b981d5"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/reference.js",
        "sha256": "099bfb89e70b7ddd5633b53e636ae96d702763f1c38d94d770cce31071760515"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-config-catalog.json",
        "sha256": "e0f4c187abde1a8928ca122d739658e4d3708beee3243e8e5539123d0e08954c"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-config-schema.js",
        "sha256": "61b15ef8ab0cb24f78e7b795698fe1e127773609afbd60d73e3cbc2bf47c909e"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-configuration.js",
        "sha256": "36c34ebe0142e81138f7f51ab1bdde1f74e514096cf6bf28313b32c8b9d14739"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-design.js",
        "sha256": "456d771da45b15cf6028154aab417a941fc67cf9e55723f57b6561345111c13a"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-model-catalog.json",
        "sha256": "b90cc0727c2b2d4a7a8380185d8622afd876671e3cb192b1736d2105f92191ce"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-model-schema.js",
        "sha256": "bfeea1ba4589484095b38939d38cd444f7fae31dbeda76de2b87b7fe58b77157"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-model.js",
        "sha256": "bffc856e45f72f119c4448454786fe65dc933f60d1252a8b4d9cedf399352955"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-review.js",
        "sha256": "71d29daca5a75d74e97af69154bbb7b23964bced76d2e6ff24bcffd288cecdcc"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/repository-tooling-validation.js",
        "sha256": "80b920e01e8119f59efdd65f58d7850cb42d307bdd979ca6340de84effc1d4a4"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/resolve-effects.js",
        "sha256": "39db059c20639af01c78ca1fb8f50a4b1a496309dfd424ce46caa9f6fcf79a6b"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/scaffolding.js",
        "sha256": "24c52a5ebd1bf69e50731ff46f71e2019a4379e153c708e098122365ed90d89e"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/schema.js",
        "sha256": "7e5c54d90d081d605eab32d8eac24db656bcd214d7fa811ea777e5732db3cae0"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/seed-fingerprint.js",
        "sha256": "1a94cfe97209be5404f5b6d3aeb0fb15c006bf300ad9502fe7d081bab8b0f88e"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/seed-preset-catalog.json",
        "sha256": "c36145ef1ba12946696e99d5ee58b6354cbd1fafe24c753ef3defaa29d385fe1"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/seed-runtime-catalog.json",
        "sha256": "4e5320b133200626c6f7d020854eeb2ea940e1cc668036fecb454f72a4a2b9dd"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/seed-runtime.js",
        "sha256": "87ea3b7a167731a387fc3c3a2b98869ec6009f4215a4797761135df31f440252"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/seed-selection.js",
        "sha256": "eb0596b613bc66b78b5010c7b8d2ef04a5f81d72608db0b1e6566b1befe256ca"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/server-architecture.js",
        "sha256": "b6515f3db5c80e8f333a4b823eb37dd6928fae3ce181279c75102204760b2cbb"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/server-boundary-contract.js",
        "sha256": "b88f5502bd04f5f0d38d323c98edf6941c6271f27860e66555108f4ee4f8c4f1"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/server-runtime-catalog.json",
        "sha256": "b1cff01d0145609a82030c9b1bd6986a6c785ca7a0a7f48fa7aebb65714782bb"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/server-seed.js",
        "sha256": "b0e6aa868a1649397f35253acc67c9a23014c2e787baf6809245ee88f7d52348"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/state-contracts.js",
        "sha256": "7754e3e7586efe5a49ef7499c5b7e7ad7f6f29e5e442bcd88da3a65f9f941c1a"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/state-engine-contract.js",
        "sha256": "8b38030cf20a48f574e79b489a4136c16a844c6987401dad7f1bc1063f7c830d"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/state-policy-contract.js",
        "sha256": "46bd0eb2fdf3a3888b7c7fe0459ae8a1952cdcd12923ec3e7a6845a769002f57"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/style-policy-projection.js",
        "sha256": "ee03ddca5bd8a0c1360ca0d0251a3ea0ba09ffa79c81d15f8c9cfd1b9b45b144"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/style-policy.js",
        "sha256": "84af0779d1aca369bec1ea22a73a85b8151912a40644cc7e555f4a3027ddbc3a"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/system-contract-evaluator.js",
        "sha256": "6ac2a0ac105131825438bc84fa3b8a6ff0557a1a611d699e354a82928c7657df"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/system-integration-catalog.json",
        "sha256": "e60fd6f11e87e2241f17e5d5ec07ad1280421a10e366b37f8036fe3bcabf259d"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/system-model-schema.js",
        "sha256": "50edcede2567ff183365e5d654a3e44df687811568adfd04c26e4c2247ba2353"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/system-model.js",
        "sha256": "e1309ffa6101c32841b4b24276cd0bec82f009c95a039f7c704a9ffa0b3b26ba"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/system-rule-applications.js",
        "sha256": "f210bac157ed484447b6dc3d81dca9dd081bc2fc5d3947ac00e7f3d11d9dc6ca"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/system-seed.js",
        "sha256": "e504f02f9b7de9bd7ee68e8a5c21aaa94406e23187d6d78e40a7bf5927e1b4ee"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/ui-model-contract.js",
        "sha256": "1b037e2058d36787ce57d9740b428071245abd35cbb55d1049f29545db050d6c"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/ui-policy-contract.js",
        "sha256": "3cab70bc27ef585ecc9720a5fc3da36412a298dc0346b9d9d710a3939b4be26f"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/validate-catalog.js",
        "sha256": "a7c2d1b13de0fe0d1e941d3aa9f7483ec5fedc273886fab2c6e990854840f664"
      },
      {
        "path": "packages/analyzer/src/domain/architecture/workspace-graph.js",
        "sha256": "9dc1d2d0ff37712068f7936d04d3187ca06cfa2d9fcba84b8e51aec992da2318"
      },
      {
        "path": "packages/analyzer/src/domain/configuration/explicit-config.js",
        "sha256": "2bd9ef94d0a3437d823f7d570bb67faff48f4ae2ac22c53539871d188a11bf1e"
      },
      {
        "path": "packages/analyzer/src/domain/configuration/ignored-path.js",
        "sha256": "8bf9958845e5e5b84a5bef566df757cabafd1366ba251ef77c62c8ddc13c3b33"
      },
      {
        "path": "packages/analyzer/src/domain/configuration/package-policy.js",
        "sha256": "f6a1327976f705ff805122679c0f56e58544fb86a8fa71c8d7252926a2160626"
      },
      {
        "path": "packages/analyzer/src/domain/configuration/paths.js",
        "sha256": "a31fadd1fbbdd597b3630f77dc6558435ca6b73283b767c82e49dcf06c47f23a"
      },
      {
        "path": "packages/analyzer/src/domain/configuration/repository-config.js",
        "sha256": "293ebbe0125132c843f5d2fc47b5eaf9d5a4c8f4550cf8b6436cdac016f69c56"
      },
      {
        "path": "packages/analyzer/src/domain/configuration/resolve-config.js",
        "sha256": "d240edeec429261aa6f415e74174589885878666598a20952f2288191f8a3c3f"
      },
      {
        "path": "packages/analyzer/src/domain/configuration/testing-policy.js",
        "sha256": "fddccc9f515d6c14dccfbc66b772cae283b0726d7a5aaffc10cca00319e3af48"
      },
      {
        "path": "packages/analyzer/src/domain/diagnostics/deduplicate.js",
        "sha256": "f86bb9c852703678e66a9d3f67b3bb7bf35aca41b0de429ef76b81d24eed27e5"
      },
      {
        "path": "packages/analyzer/src/domain/diagnostics/diagnostic.js",
        "sha256": "6e63cb1dae325668cb60910ac4c1bd10594c96904c7e4e8946afc04c645099ca"
      },
      {
        "path": "packages/analyzer/src/domain/rules/change-policy.js",
        "sha256": "53c9852625788d134b94252b57306e72909a2cdf0c26f6471b68a122990c8953"
      },
      {
        "path": "packages/analyzer/src/domain/rules/extensions.js",
        "sha256": "35f348e73bb3d9c76ed83787f105f93536a53916b6bd65d2e00629062c47f3e3"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/application-to-infrastructure.js",
        "sha256": "80222322c61e65d202b8b7c1e48a8b4c631b4f86ee0ec8f9a526da59376f3665"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/application-to-ui.js",
        "sha256": "2ce3e23450744cfaf4b0cedd2240c25194e7d617cd4485181b08a1aa5a08753c"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/boundary-successors.js",
        "sha256": "5393f6d20cf200b32680deebde1a07d9f773c4606326f560f95e6879429a17be"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/cross-module-deep-import.js",
        "sha256": "c0103025c6795b6e2d48ae8f822573462143012e710844d5b7035947b897b662"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/domain-to-application.js",
        "sha256": "f0843b91178111db81645137c7b2cc876bd543517c2be503b82f8b3a91722f8d"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/domain-to-infrastructure-framework.js",
        "sha256": "efc335a009582891c00bdeee81cbd41ab77f54c74d01716d42c224384e8f9b01"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/domain-to-infrastructure.js",
        "sha256": "5c02bccd1b7d3cc697923099b0aa4485161368f627e0c0de1b60c46b33c6549c"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/domain-to-ui-framework.js",
        "sha256": "603a05a14064b7519137589fcac5b76a7db546324d096b7e0ed0416180702a80"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/domain-to-ui.js",
        "sha256": "957ef669e50f9fec2af945e24e241f99f21f5d7483a044554ae6ae61723ca5d0"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/explicit-port-dependencies.js",
        "sha256": "d6389de28b2c5b5f10043d0871d9c069f75706aa35c92738743e9bb6ead029b2"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/fastify.js",
        "sha256": "e12b2559cad0ef93e29c04e083844b6ff7699f82ca82e6f136ed0348df8ea849"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/forbidden-package-dependency.js",
        "sha256": "05330499d3edf6c9cf411f9a55a16c012dc6b1c4e50f6521d582461b14bdb069"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/index.js",
        "sha256": "2a0af0659ba53d7c09ed8d4e14159ae7182e3d37912662994af37dc96445851d"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/infrastructure-to-ui.js",
        "sha256": "9f3df1ced6bdae33eeeb065f949a8617a2b5b73eed88eaf39c7c0257d203dd88"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/inner-layer-to-composition.js",
        "sha256": "f6dc1e9adb14757c341dd0a0cd512449525840ef1e080be4af8b699da5064649"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/internal-re-export.js",
        "sha256": "90460d074581cbe458c2599a464c91e2a221ebe25c8b1c14aaa870f3f07292e4"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/package-contract-boundaries.js",
        "sha256": "c5ad5b9472b4b9bfa56711e95e405269c3d3082675080e3d31e6ddd1c4891253"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/pass-through.js",
        "sha256": "235a21d053d610febf29e6cebecc955f4c2cbff924783e2a793e23da2dc2fb52"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/port-adapter-rules.js",
        "sha256": "0b3dc300e3d09bb2b381b62894f2462794ada8cec7e995493260cda72a0cd58f"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/private-infrastructure.js",
        "sha256": "94de9d3d8ec9173e27cff147f1619909d05627f3729366d394fc63de75c90d55"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/private-package-import.js",
        "sha256": "02da477787456ceb7017f9940fa46d39806ea34aaf6954b6cba240742f484c91"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/production-to-tests.js",
        "sha256": "5a07c1b92ee3e8325ea8643b9b91f5cf178f902cd97ceedce010698574478f6a"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/public-api-export-alias.js",
        "sha256": "540ccd50ee883b1c7b05ce60adc41f56cbf21a2f8148faef27d043fc64547703"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/public-api-wildcard-export.js",
        "sha256": "39060b2069c5bde8f2f7a9aec693a9dede202e66b1f18140b11a974fda1d1683"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/public-infrastructure-export.js",
        "sha256": "d555dfb7f5c3e2e5e028f37c648180575560cb69caba8503cf23e20251c1f9c3"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/self-public-entrypoint-import.js",
        "sha256": "cf5d9b0c66881074c3ca6bb01ce0230e6feedba7ccf8effb42915d7647e3ad2a"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/server-boundaries.js",
        "sha256": "713a6cf7f41d90d3ca23ad161a392f20456a449f0295312fe3d1ce41bd446a58"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/shared-to-app.js",
        "sha256": "a05abdbb9b79c7a72ba5260c31732317b48e17056706161aa237421502500e85"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/shared-to-feature.js",
        "sha256": "643c5fcf668af79ea7ce19a5e3b3668e330ce6a79025415c8f3150b89f222983"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/state-requirements.js",
        "sha256": "0ee576fc12295f16f87b3d0cdd594e275ceccd4622de356e2e05031c44b3d8d6"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/state-selectors.js",
        "sha256": "92c562e084d6968023771b3193fea76a37c6513eda19cc1c81e8289494083026"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/style-policy.js",
        "sha256": "cf09e34f5e9792bb57ca92dfe692abfaceb16e7b484dd520a035b52d8ea80524"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/system.js",
        "sha256": "c5624935be8df7c64217fdd3647312cdc95e771a5bcdc8543331ae0050720f8c"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/ui-hook-placement.js",
        "sha256": "547b0a9c4de53ce9f1a320b7ac645f865133157ef8a8cfa57c36b8f571b6a0aa"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/ui-model-placement.js",
        "sha256": "c243a5900039c017e9f140b43abec734947058623a6364288a8cda6be9362452"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/ui-model-purity.js",
        "sha256": "2539f97a43268a17a6f48c4369da29ae9c75412599090d55c997125cedfd0343"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/ui-to-infrastructure.js",
        "sha256": "65b4dd9cb3e34dfcbb26780bf0000454e3ab16bb7f778ead9fe20c47321d167f"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture/workspace-graph-boundaries.js",
        "sha256": "87510278a2f3774626150409d029088a0d777dc66b94c3604aac704046e90c02"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/architecture-metadata.js",
        "sha256": "d780b2017397f6cc92f77b0a3b5e414989a256cfd69f14b0b00e29b515ad8ef4"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/define-message.js",
        "sha256": "8ad57d8270de6843eaa14c8b4a3a238a4087784ba63ad5db58aadaed8d22f5c3"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/index.js",
        "sha256": "0c3afe6d0213bab1c868b99ce5e3abc11c2277fc08feb7a5df85fb57c5a8045b"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/inspect-rule.js",
        "sha256": "72948ad18e47ce86f59fad02829a6d78b01219be09b8d160fb9e2fd1605d0067"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/message-registry.js",
        "sha256": "81d3f23de994647759b43bec9ba231fef0a4957dcf421fd352cad7751841cab8"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/parameter-schemas.js",
        "sha256": "81b0541cc066660fe04384d04d3e8bf6c7776e13479299525b23c370b2a390db"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/circular-dependencies.js",
        "sha256": "f79dcd7aa37f1bf175b63139db7f7eafdf661b6b0eee62d0006663787666547a"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/duplicate-exports.js",
        "sha256": "276d32c7aca7f34d4c778879375fa2f9d04a5c868d7d5ec754157cffcab4e8d0"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/index.js",
        "sha256": "c9cb844b87d875c2175362a9128826adb32605b50e05296746ed6c92f1b1344f"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/library-dependencies.js",
        "sha256": "4ac3dd4b5a61693d32601c87bb59763ba40abd37beb86af92a3905f51992568a"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/production-dependency.js",
        "sha256": "62fe47c8e0b792e0ccfbc7275c1a89e8e73aa169d1deb9bf296ed177851323f9"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/published-types-dependency.js",
        "sha256": "b92a65d414030a7666c5222ff47139e4d557ac6c78bd54509532fd674031ed94"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/react-platform.js",
        "sha256": "d2bdd6cc710c243bc8b2906f26d8f2e95308a0f4da9891ba71d3b759c4e00b3b"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/reference-structure.js",
        "sha256": "47bd4ce0ba16e75598a3611b5e60f08c4a347097c91ad84735d8f798ebf0e229"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/source-directory.js",
        "sha256": "bfe455ac92151dbef2777290a7cd96368441e141ad1de9bd4e1283beee9510e4"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/typecheck.js",
        "sha256": "d465f1635f10a2301638029f3bf07f3c7ad4a5dc540871d0ae1c798c2543284a"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/unlisted-dependencies.js",
        "sha256": "bd3917ada24eea6ca3b05641b5b601a85eeda41451001781345fe8d307440822"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/unresolved-imports.js",
        "sha256": "f614e9ce42957428b2705b94d87933ba3aa5e360dae1aa36bd916659e3ad9ff0"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/unused-dependencies.js",
        "sha256": "ca9ec02901a19dc3c608a9d149eabd536ae9fb40e3de65498ca0c0e84c4b6903"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/unused-dev-dependencies.js",
        "sha256": "5eeedd4eb841ae178f6791ec566ef457ef9ef85d928ad25928a0738de7e74bc8"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/unused-enum-members.js",
        "sha256": "91c3e9de7c9dfaba692a2baced5eaaaf6bb46736432e80e777ede5644e938ff0"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/unused-exports.js",
        "sha256": "7e0c924a64294e973dea0f3a98a131e89d0dc9cd4f55f23dc28fcff853ce4e20"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/unused-files.js",
        "sha256": "6a455c4921d4aa1d3d6c0205caf275469e065b5ec34aa3eab478eb1927d0a36d"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/project/unused-types.js",
        "sha256": "413ef75329f1407222a71f0d8bce6745028d1a360564fe08a03590b55bdeadb6"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/quality/file-lines.js",
        "sha256": "f021feee838772bd1e392ccde94104f2cb99cedc3102ab5b260c7642114562b2"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/quality/index.js",
        "sha256": "2f2317bd47c8c014898848d95ec5af5f8881313c62485b2bc9267a8c26da8d75"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/query/exhaustive-deps.js",
        "sha256": "b258b36b38bd8cc7e3941bd17b4b9ac4a5692785b3c4199d7547d5301c90efcf"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/query/index.js",
        "sha256": "41c9715f12a22961764dd323cc7c596fa0e5355e39e21ae948b85652c9012ea0"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/query/infinite-query-property-order.js",
        "sha256": "2dd1c86f17f0b402af49ca152cd27740b30dd25ce3db964df1c823d96ba5beaa"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/query/mutation-property-order.js",
        "sha256": "e0a78714b767993e4edc55c094d5090a2e402e248f098c1f146c44a218035ecc"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/query/no-rest-destructuring.js",
        "sha256": "757088d63ee2de0b8c3b8aad6b83b79709fd560c8043b7be7fb1154b28c57206"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/query/no-unstable-deps.js",
        "sha256": "c01c80a42932a0b69731bfcc3cb561998f7c3cfdc0a657f9dc8d3dea0f3e3b9d"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/query/no-void-query-fn.js",
        "sha256": "70b7dfe83f3a23bcf2920b8ef1e56ef2a6da9bc7a7625c5fe48211cc43c3ff53"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/query/stable-query-client.js",
        "sha256": "65461bc13eebd942a10569c995b395ae480e27b3c6edf46310c12895e7ab17d9"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/react/index.js",
        "sha256": "fb9c5bbcddc7237cf76379d369ac67785307384a98b2758a46575b0e5fbf2ca0"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/relative-imports/index.js",
        "sha256": "99a0a434ddc8989d820c5c44de86c706a87e7788567699c1174ea9bce51e1f63"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/relative-imports/missing-extension.js",
        "sha256": "5710f0dc7cd9ee8c49011078ccaf2b6baf9af10f61a108a4c07a47d39df3d083"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/relative-imports/no-relative-internal-imports.js",
        "sha256": "1ce210621c166e93314068e16c88e3e0d0698baaaba116c25d1f18dbca547f7c"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/rule-contract.js",
        "sha256": "0614bab13194cb7f1649387e61d902c546628cb5227604ee5a02770d192b051e"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/tests/client-testing.js",
        "sha256": "e98503ec565f6cf1a967e8da8564700676c22b7c372171797789ac28f673a42a"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/tests/cross-module-private-import.js",
        "sha256": "de5183d9ebbf44c6b1fae2ed7033e8124998f8fb488255a2d629078941180693"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/tests/index.js",
        "sha256": "2a97e03a6829d7c2ccf3319ec88a79dfbc636447f0c4205ce627829ef054a897"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/tests/test-only-public-export.js",
        "sha256": "9e1f37418bc36876bf989ad7ff5d92feeeb9b87193d7fbda0c2227d1024450b6"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/types/exported-type-outside-type-file.js",
        "sha256": "d6ec623b999888826092719ec8a9763367f14baaaea0b16e693837484bcdf868"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/types/generic-types-file-name.js",
        "sha256": "36803824015b76e128645cc43a625a69e1f03ea4f9c4cd899546d374ed59e8ee"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/types/index.js",
        "sha256": "35b31e0d41e6fa5d2e7c7eb383ddef41f2382b37bb480c80453a1101dd02ba56"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/types/missing-type-export.js",
        "sha256": "cb2f9762298f847bae197a238249e17807ca4c9f538cb6df5a7954e72f997ea7"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/types/runtime-construct.js",
        "sha256": "552e0b09edd1f1a6d7b8b305f5395ab559c98bd0117a217dd3882eca011368bb"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/types/single-consumer-type.js",
        "sha256": "406c38b6fb2811cbb04755d2e52516456829f8e71c5c82d1251dd5f984030bc4"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/types/unnecessary-type-export.js",
        "sha256": "54d8033d6631e11562afc8151a729c2cd332747d486e6d1c17de7f23d6a83bc7"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/typescript/double-assertion.js",
        "sha256": "6205540a2113e7d4289ba51f397bd58aeb18f50295c22db39e1963f9acf781b9"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/typescript/index.js",
        "sha256": "ecad9439a868faf1fd7eac25e2b640c14ddca133ad2dd9a8645dc14cae4c9098"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/typescript/no-floating-promises.js",
        "sha256": "7eeca83efb0b84191f98e7ec2e06d9b97a1f3995c289b7a43d07ac6cffad1e32"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/typescript/no-misused-promises.js",
        "sha256": "840ff39053269a5e212fee3381034606ba77b02acda263a612f90368de5df244"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/vitest/index.js",
        "sha256": "ccaef5f0e946b3a9c60d33edaff9764279e1563d37a80987aa14c178c8737efd"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/xstate/index.js",
        "sha256": "9fb90848bd615eff6f4d383371d2237e1ffa802609e46f00cdf5816c5f0c2614"
      },
      {
        "path": "packages/analyzer/src/domain/rules/registry/zustand/index.js",
        "sha256": "bf0fd119388f47ef718a3ad7ed71a101a92024b0448c4b3412b0fa2b31e064c8"
      },
      {
        "path": "packages/analyzer/src/domain/rules/rule-applications.js",
        "sha256": "e8fa68ed2d04a233f5896af4d748ef3d1f1aa1672c7888b699923129f9c5c758"
      },
      {
        "path": "packages/analyzer/src/domain/rules/rule-controls.js",
        "sha256": "43baedf4057b11f3142b99dccf728448c311663b85c92beb551900c4dca6a036"
      },
      {
        "path": "packages/analyzer/src/domain/rules/rule-id-migration.json",
        "sha256": "8c8b1f58a9a5a8b1a477e9e553054eda9c2d73318c36c80a6204dca4f4bda8d8"
      },
      {
        "path": "packages/analyzer/src/domain/rules/type-locality.js",
        "sha256": "ee17b40c394dc608d6e03a70aba00e3f682f782c7e412c241d87200d958b0c5c"
      },
      {
        "path": "packages/analyzer/src/infrastructure/configuration/load-config.js",
        "sha256": "fb5653de460e2d3092139eb5bb5c0d0fa8d57c5ac27c98c405b9de6ee1b11948"
      },
      {
        "path": "packages/analyzer/src/infrastructure/configuration/repository-layout.js",
        "sha256": "6d28068fcc293af8465bae279056401b1bc431d507be48811e4a305486cebe22"
      },
      {
        "path": "packages/analyzer/src/infrastructure/configuration/validate-layout.js",
        "sha256": "aaf630f5cb3ef55e0fc1c82dcda4919a63b0627eff6f3fd9d4d471c970961e4e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/analysis-stage.js",
        "sha256": "6da74ccfd4a674644e9002d4594de146fca98bb2f512c063be72981c84566f63"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/base-eslint-config.js",
        "sha256": "b17db537129449696ea52e7d543958659c813dd169643fe89a5f02207a087aba"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/base-scaffold.js",
        "sha256": "8550d050232105035a935aa5a208a08f0a2b24fa7ad952944106a070f4e516f3"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/config.js",
        "sha256": "d4ceef25f20f14598a6da7962bcd7d524c962846cab3dc6d9fe82e21396344e0"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/controlled-boundaries.js",
        "sha256": "52a1cfc39529b227d656832bf6dad61ecbe29a78957dc8d39e7c567821aceaf2"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/create-config.js",
        "sha256": "aa88121780b5984e4b9f21e297af81c8ed2d2fe2e0e1036687a698cf524a99b8"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/eslint-rule-controls.js",
        "sha256": "46fd37581719b8fdf5a2c16fb64879ee5c8d23fdd2cc91e75dcb97e5c1a865ef"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/eslint-rule-options.js",
        "sha256": "bb95a4fd39414e81b15439a6f31f037a69f3c83d3e86e2f5c3f7491f8bbfb2b6"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/evidence-formatter.js",
        "sha256": "b049e369d818dcf614f4b006a48686c73a09c5f7b5b0040e9025b30d5d6fbef1"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/execution-observation.js",
        "sha256": "adde3139fc69864220eb795a9a072fba9961c6af7c8bc6f3cfa33b9b2e18d29f"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/extension-config.js",
        "sha256": "068827a39eea957e517704e5f6dcac1900752a80f974c2361b20f920ae369083"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/feature-import-policy.js",
        "sha256": "1cadd220103489d83e0b87d30c88c6d0f0e4cbc612248213540bd90694381ee2"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/import-boundary-policies.js",
        "sha256": "a20d0776ef9cd1c9b5c51c434b945f54cbb11596840a407181d5f60a3cd240a4"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/integration-descriptors.js",
        "sha256": "1a3b22f1eca20f35f82f98ff339faf232251c0d1ed2b226c8d0980bfddc527a0"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/library-eslint-config.js",
        "sha256": "53425bb36a92ebce38ea2efee2721b828a7192561c66ac4aa46a5696716c1ec7"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/library-integration-settings.js",
        "sha256": "148a780d211be77c08e8720bd5bd6c1fd8ea253c7a767827328f74e166db4394"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/lint-diagnostics.js",
        "sha256": "60f9f4fb5c9d3dea9d337ad7c52a10dea6e2b7385c403154a7ae3f982e3180da"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/lint-runner.js",
        "sha256": "b5733b520dd7bfa6d66512f619669f514497666ad2589222fdd9bc51013ba203"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/plugin.js",
        "sha256": "56b151a9b023b86aba42945c065c55048f794437231cf353513d1cd7d278a953"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/query-eslint-config.js",
        "sha256": "7b84037bd4f09daf33ad07036e90f0a06af7d34c07da91f7ba3fd15eed82aebe"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/react-provider-adapter.js",
        "sha256": "c11473897cdfcb9c613ccf6f276bfc06372d30b19bef31e6c25c053286f2a6f2"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/result-integrity.js",
        "sha256": "635bfb3ece5ee62d8c04240317086da4cee28bc5fd5aaa28299bc89ba3962cc8"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/browser-effect-origin.js",
        "sha256": "4e9ca243137b5c2a20e4fb43b066f2f7395925cc229e945a43ef95d74792edd1"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/core-boundaries.js",
        "sha256": "31cca69a4c9fcf8c887cadb61c9715f663410f708cf2594eb13a374741be9b87"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/core-io-visitors.js",
        "sha256": "b667d42dc948f798e534891e6819c5a95edee0d147d2f457a2a6a096d9e7a723"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/explicit-port-dependencies.js",
        "sha256": "69ac3ab2392b852d2ac0d404b5b7f83a069bba9957453a77ae04dc41597d26e1"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/library-boundaries.js",
        "sha256": "82a79f13262ca3c0730470973974d31128bd62bb147cca895436805f3798004c"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/no-internal-reexports.js",
        "sha256": "3e157646ddcaa5af2bcdd6539fb2cc4eda0b9cd748dbce3be1131faa6b561299"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js",
        "sha256": "66864930709e8866b4c9f07a86459a9c13bb7e7b6e4bbd71039590e8a73c80ac"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js",
        "sha256": "20d8a1f53ad82df98ce0e14f1574f05ccc93c52465e342eb4207cfac635f8eb6"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js",
        "sha256": "29b99fa9f36a171ec2fc16238e2794a8f8b7928fbb4f756a9c0197e052db27b1"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/no-self-public-entrypoint-import.js",
        "sha256": "d92bbfe695758b219da9a2c8bf2a79fc73b2b588c001d624a64e68a688d1af9c"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/node-effect-visitors.js",
        "sha256": "13890b817b2efd923c318f57fde9abc3d6d22f6227fb4f52d216c6cb7c6be452"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/package-boundaries.js",
        "sha256": "013870dc64412e5c29ca17665bafccaa51c7b86c8614c858f0f094e48bd37566"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js",
        "sha256": "c45ae94ee41a9269d1a9c24f2da0f5161808d293bb893291fb2dad8c0fa5ddee"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/presentation-purity-visitors.js",
        "sha256": "85949217e49ef7d73fb4ab98b198e48ed8d40231bc7f579062691ef54951242a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/public-entrypoint-only.js",
        "sha256": "5cc3dcff61cc00966c9d8cf8051d15d45aa06f74435df32072b832f047499304"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/shared-rule-pass.js",
        "sha256": "aaa0468a47e18c42de057a50b7a1fafa04e08b25e32fa82a17de31172eb723ab"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/state-access.js",
        "sha256": "c28a915e229b347cf3c94b61d1fd6c8f501ff8de1c70c50c408ca5787715b1fb"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/state-context.js",
        "sha256": "46f481c3e098955b8ac787ff822d560fbfae424913c032ea079871f833d2f723"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/state-engine.js",
        "sha256": "0fb51612bea1074bb6fd1270718c7b748beb82b97ccde708ace2d88a64000910"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/state-imports.js",
        "sha256": "60d42180758363976a83c29ceb1b7ffa7a87e2e4ede7747eda0004dcc2fadb2d"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/state-selectors.js",
        "sha256": "a4b49c68b2e0e4fef97daa1a94916e133249c501a2aa8531ca5c91507c57ce24"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/ui-hook-placement.js",
        "sha256": "31735de8bc462bf60462bbdfb26d46b7bc2406b77ee54bb12b3e09043f7f809e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/ui-local-state.js",
        "sha256": "4933aca2c5a94fa3b137c95993ac6d9dc975e1742434ffe1e769cae11317bccd"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/ui-model-placement.js",
        "sha256": "7b03f429a92f8f20bc7318890cd55af876f46999490a481a7947181f6f91bf95"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/ui-model-purity.js",
        "sha256": "ed090e6a1569e491fa66aa0810a626d72a72a4a86d760e1aba45770f352400dc"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js",
        "sha256": "b8d7b077ab582cda2014b9e9e0d97a4052aa296e6005f8eab088ee65c817744f"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/zustand-context.js",
        "sha256": "c0865981fc73b162be202b1873f3cb7b895995f2a6f6799915364e0d24a5e6fc"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/zustand-selected.js",
        "sha256": "a6b12f1d03d25cd04ebbad50b6837ce71bd929a83b1a1a309c1d55da2dc164f2"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/architecture/zustand-stable-selector.js",
        "sha256": "d121e45a9e95332c7ad065a18916e4c8425e6f736143f089f6c2847271dff086"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js",
        "sha256": "f9a55127b87ccd28f2becb36579237f2b68ef25e9d54570cc32d32c6712e3a11"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/relative-imports/relative-import-extension.js",
        "sha256": "58886a9bc782287bfdb4a261b234e7563f82a6b3ef45f1b8d03c3d92251f3d46"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/tests/test-module-boundary.js",
        "sha256": "f1cf33c05b2081ca66313089663ab54a36a29f344d3936f88329b64a8a2d653b"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/types/no-types-types-file.js",
        "sha256": "e3a754c036085091f299f1392821b8be0e4a9f5ef4cbaa952e96d82aee9e523a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/types/type-file-requires-export.js",
        "sha256": "deeece0b6218ab1b1f827019bf182ba6c1cfc9af9dc40454bb745a357f1606a3"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/types/type-file-utils.js",
        "sha256": "5c0859cf755556dca7cb61f48e8e2294fe21abb7e407a54ab95f4862a8fba58e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/types/type-files-only.js",
        "sha256": "238ba6f59ffa908342f79e1c184311cd56f9d8b4b1c8a935fe1c6634aa5459eb"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/xstate/ast.js",
        "sha256": "23759d817573508c3b9107c80fcd5f5c0cf9daeabc4055fed441a41b727bb8a8"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/xstate/checks.js",
        "sha256": "1984bffd1210751b1b20d32b1e4f01b4e5c3c1d9a9a74288b9c18bc8359739ed"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/xstate/index.js",
        "sha256": "50fd520d7c7e845dd5b62178e7cca8b9f67f2dd27940dedda75fc1dbfc04d490"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/rules/xstate/machine.js",
        "sha256": "a51bb97b63fccdf9e539f50592a93166cfa1d3316ed9fb0fb5effd8593666cdf"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/state-contract-settings.js",
        "sha256": "5fa1bc1441d07f2417babca562d49a2435b721818c3999f37f30adccaa5123dc"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/typescript-rule-adapter.js",
        "sha256": "533a10a62348de9bfc6560e61394b166fd011f63cdb2231bdf048d68481a7bdd"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/upstream-rule-adapter.js",
        "sha256": "6f8e070f45e907c3848b6017b5e68d71aa3421f7cac9b7abd66d5ffc3b83c973"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/vitest-eslint-config.js",
        "sha256": "fbd17953bfd87be9fa4501026c9799e2d9868a8742a5c0cf93bb7faf024e6ebc"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/workspace-client-lint.js",
        "sha256": "d0a67fb880eb551b83602e4d7d55e7243cda5c7a2122c99930992485cda133bf"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/workspace-lint.js",
        "sha256": "a62e765dbf3f4a992568416fcb90a5d07577cb6501d5f8c1434fe17974054a69"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/xstate-eslint-config.js",
        "sha256": "b6b36a99ae99dcb88820570534b4f2f79270f092b1c0d38b3f6511547e6f8cb4"
      },
      {
        "path": "packages/analyzer/src/infrastructure/eslint/zustand-eslint-config.js",
        "sha256": "bd2d2e52f7fe91e41e6b6a3fe12ddc596fe807920b1a68c581d618d3f3e80803"
      },
      {
        "path": "packages/analyzer/src/infrastructure/extensions/extension-check.js",
        "sha256": "0d644efdf32a2b9d7667baad6c98467fee46275486fefa76b375905ab9f74cf2"
      },
      {
        "path": "packages/analyzer/src/infrastructure/extensions/generated-noop-extension.js",
        "sha256": "86f77c1672217458dacf6c6b3d18066f470808c24f7c2ae8f14b55ca13ae7d5b"
      },
      {
        "path": "packages/analyzer/src/infrastructure/extensions/load-extension.js",
        "sha256": "94417acd23619011c7f87fe1b23fcdfca4508bbf6d09c89ab6bd73d48eeecc5a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/extensions/run-extension-check.mjs",
        "sha256": "c0f31ed7aab6b0faf0b30c65284f60db381feb4a76cbf104062c92ea49597603"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/client-testing-seed.js",
        "sha256": "d6b2d476ec16c5f40ca514fd8276f8c6af50ebfd397ced9d5503ed8c8c5ab51f"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/discovered-tooling.js",
        "sha256": "ac4ff92e6adce668a89525c8163b6a20ea4026184dfbe3efe96f6f7819494cee"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/global-state-seed-source.js",
        "sha256": "6a306066971fd0d94577451d0e205a07fa9dce8eb3132c3b9453638823d10a86"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/injected-operation-seed-source.js",
        "sha256": "453c52b95e17326a4feb0d28a38bb6b051900ac38751cd2e4b6e7a38b73bbf9c"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/query-seed-source.js",
        "sha256": "625a6200db55ae95576f7e656735c140e40995dd3ed1c97f503033276c2531c2"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/query-seed-tooling.js",
        "sha256": "4e3ccc3e52e158336b3373946eb56b79669569145e67451013aaeea6c6d0a771"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/react-seed-source.js",
        "sha256": "5eeaaae4f136a2a65fdc66b72b92689e62153391e6cfd178dec0e63078bb9081"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/react-state-seed-source.js",
        "sha256": "a2affb3940cc0a2002952fe26a2ecba6564e7c08bd63e8fcce60419dfb5bdd10"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/repository-seed.js",
        "sha256": "ae0784bc788ce07bc36c1a6d10a23e56006f0a8dbb57ff134478fbfecca61c40"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/seed-import-order.js",
        "sha256": "f790d726a9fe1e633eace6f6d50466248f4e2282eb51753d95d8d191067d72ca"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/seed-runtime-adapters.js",
        "sha256": "dd3d2f5058663c86f62bbace548d37838b67e7e1f1aa42bd72952c80d4abb75b"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/seed-runtime.js",
        "sha256": "aa2e4e2ba0f1ef7e45912b398e1d338b81e86eac00ed72718e70e5114ff57e4e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/seed-source-metadata.js",
        "sha256": "47275194d7ef99e63fccb342ea43fb82a18749cbdfc51d652a921507c01f3feb"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/seed-template.js",
        "sha256": "508fd989fd3deaf9c3bbf6119f84bf2ed973298f05211a1385e8afbebe33aaf0"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/seed-templates.json",
        "sha256": "8d5d0587a79e8d75704db4019562e8ce7ca8b63f424dde5ca7a3b93e29ad9292"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/seed-tooling.js",
        "sha256": "06426eb73be4d69ca906bb81120ab69b528dff41329430f36e9de40467894cfa"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/server-runtime.js",
        "sha256": "e87147d32930aecf8f2a011747bcaf46a617aa717ae4ab1fef18d961cc2bff12"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/system-client-runtime.js",
        "sha256": "50a12974cdaa2a09440d64c5b6621c391bd5cf54a521adfc1d616e4438e99075"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/system-package-runtime.js",
        "sha256": "045fbdf00877e9fe3ce9a40bb06edd9dfb48f3ead9f2a66d75199b601bd9b94c"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/system-runtime.js",
        "sha256": "a3e1968a9695b67a32f4f8b918abd711449919bd826b02bcc8aba98719a5c3f0"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/system-server-data-source.js",
        "sha256": "018d7d953aad858cf359c1a7c45f53b538c46c9078c0632a6a8596c25a80ee6d"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/system-server-runtime.js",
        "sha256": "3f1658c3fe524cf4f047a49c63c177d834ad87451bc950f5b05cff3293116627"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/system-server-test-source.js",
        "sha256": "75bbdde8b448acb76153f5e6def12743c207e6ab465cdd385f8d17cd5ffba3f6"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/xstate-runtime-source.js",
        "sha256": "893aedcf52ff5cce3b8a17aad2d93ad1ad79458995d9d794b40bd47cea67a74d"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/xstate-seed-source.js",
        "sha256": "e7c773fed6baf98b4e38bee7d98deca0a79d0e03f2d63e845005147e94b1907d"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/zustand-runtime-source.js",
        "sha256": "d628304a4f4483eeb4041192370bef3a9747e66e929d65136487eb9cb844a4fe"
      },
      {
        "path": "packages/analyzer/src/infrastructure/generation/zustand-seed-source.js",
        "sha256": "1e4355f9090e3e76609642a069a4b2a93079bb56205d5c50874a8b7e811d3b35"
      },
      {
        "path": "packages/analyzer/src/infrastructure/knip/knip.js",
        "sha256": "9ce754f4bb59d2b71f5d9ec78d356294b3f950d5564eb1fba0715f349b4eadb7"
      },
      {
        "path": "packages/analyzer/src/infrastructure/knip/workspace-knip.js",
        "sha256": "d02fba4b574f401ea9752b1e6a80a73dc601ef123bd28e7eb4e2b3a69c89e282"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/analysis-measurement.js",
        "sha256": "931411ae27114726f3f250426c21311453dfee34676e8dbe8a520f8fe8145ed7"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/analysis-stage.js",
        "sha256": "8a15d946dfd22133001560736b4b6fa680af671361472ded2b4bfc5111779c09"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/analysis-toolchain.js",
        "sha256": "e56cb566e197e6b3991511127aa8169e02d3fa82e794d259c1c43c3c09d8fed1"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/change-observation.js",
        "sha256": "fbcdba92317441c7dd55ba32b5639f41d4dc9f8e6bf5d08ca757c4010e1ef2ab"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/client-testing.js",
        "sha256": "7ebe2b5cf78bae11877a74716dedc78d24919541cc1055c52f74999a6b1d9743"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/file-lines.js",
        "sha256": "fe910403acd7a11814d956f1199a0d9875f15c140a74cd0e5e7193c44274132e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/library-dependencies.js",
        "sha256": "4d757ff9d78ea9093a1e335d8e45ea8a24e2042c2157b9fd8be37a1592f583fa"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/library-integration-manifests.js",
        "sha256": "30b100933bbddaf8fbe017404e233986025cfbd87af390b506e47beb617daa3a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/react-platform.js",
        "sha256": "d5cf18dd1a9215a3a3e86fc6a15ebc6430d14bdbee1f6cf925a269f4ba1ecf0b"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/reference-structure.js",
        "sha256": "633fb4aaad3d29379ef3ffa82c7371ac1f35a89e6f6a46cdb5b534efec2aba3f"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/source-directory.js",
        "sha256": "4356e9be96c02671f8d2e2461cdd6d2154b04210f2b6aa0f1be5e4281613151e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/styles.js",
        "sha256": "b8334fd31d58341d42b874436038427abf992faba06266a553ed0dadd0504ab6"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/test-only-public-exports.js",
        "sha256": "2f2eae70eb0ad7202552e4f928b4f0885b679ef67b87aebcc7091a1db49c931d"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/checks/workspace-graph.js",
        "sha256": "1b1c72c55ae74b2265054a5ae70c7f407bbd1260b2b73fdbbaa943eaca50bd04"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/control-coverage.js",
        "sha256": "6b64e0c157ecf4939223977f6c20a85782a3544d44064cbf051192ecfb6ed0c0"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/eslint-module-resolver.js",
        "sha256": "35648127948b1e967f7341b543450e69d83311755b5e8e6d756ef01692f0a257"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/fastify-facts.js",
        "sha256": "d633f1b5d48ed50b7f9fe6a7ef0780697d89207c8e38604f73c5fe48780da737"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/fastify-knip-facts.js",
        "sha256": "2ab8100d0eae61ef2975e0a24dc065f7daa702e5b60209ecfa767e934b3a0a6a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/ignored-path.js",
        "sha256": "5140f07d5aec8b27fc7e1fc85b246e801e0a766d17bf12b94b02a2420c207821"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/import-facts-cache.js",
        "sha256": "28418065f76341c3320a980515adcbf2d2649f0131f1627bdbb9ee4c7886024e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/import-origins.js",
        "sha256": "056c58986b36b555bc74d0f0a510f1b77c5e73acbb2380aaeccafde91dabcf40"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/inspect-path.js",
        "sha256": "87e8ff6e73fabe0fc4752705e667f4513e880532edd59d1af8339178c82c2352"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/migration-import-order.js",
        "sha256": "5b4fb5d45db3fdace461b38964ca69e8be42d35ea18a1d7d23733d8e372e6d7e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/migration-references.js",
        "sha256": "606fda886956e75e5c151d07fe8f6001f3f997f53150ffc71e1460d1390312e7"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/module-dependency-visitors.js",
        "sha256": "770f11cda5ffe6b5af58010762120a85189b598c5ea12ce719e6f0f3ffecedc2"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/module-public-api.js",
        "sha256": "282dfe43bfb0ac372d7aac3f4e78057d6d099200783f14a4764d90ae68c48bf9"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/module-specifier-resolver.js",
        "sha256": "40743d87e990f1464b32d8df9015db235ba814c7048dddca5961a5739893a2ea"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/monorepo-change-observation.js",
        "sha256": "10f5ab26d01140c728117dab4fd0699594777051c4bd8697236803f213fb84ab"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/monorepo-migration-references.js",
        "sha256": "b43f14d0f57c64c05b705f3e26605e9ed9802e30b2217f223cab70e3f090535e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/package-context.js",
        "sha256": "ebb1c6d9bf44a3a4f97fbf7e111ba8f754b98740ba7e7dd3c5acc99788197d2f"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/package-contract-facts.js",
        "sha256": "c693479092fd2ae06035f2902eceb337b54baaadfede7364db7a01bff11a7a10"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/package-declaration-facts.js",
        "sha256": "5cc91c562a3115a70f7658ca3b4b49afbf1720fedf3e9ab50ecf2974dd6259c9"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/package-inventory.js",
        "sha256": "a5c2232ef988e749545e004af04bd3aedb8a0737e85d0b2f47af6568e6eed906"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/package-target.js",
        "sha256": "44fc51ddc3d65e27b541626c20ace7765c3f60eb7d39d6a22c08a8dfe480fba1"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/path-inspection.js",
        "sha256": "de25173f7d60a69fbe560f235b2777f74306fd8738e0777940dc881cb51efde0"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/port-adapter/ast.js",
        "sha256": "c7bf1a439b7c4d66870039354a71f403e1005d11620271e526a8a33a4354ac95"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/port-adapter/collector.js",
        "sha256": "ef70d9a42354cfbfb061878354ca61038b2b0fd60e8ef85ff814c804e373b824"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/port-adapter/modules.js",
        "sha256": "ace43354d457783b990f4eea35cc6332c2e1c39fe92c7fba13aeea33f217190c"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/port-adapter/relations.js",
        "sha256": "a1172620d47a682c3a8a6c458e17d8411596b512761b1bcd9ae44115d3f2bd06"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/port-adapter/roles.js",
        "sha256": "7ee951b269ab43f7453cc27ac3a401c4cc3b1f26225528f477414bd70cb9f612"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/port-adapter-facts.js",
        "sha256": "9913652263e6b3d4bbb5d59212f56cbcd02499c17a76a6fa5180ef5e9b998b69"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/port-adapter-observation.js",
        "sha256": "43f27ad2a05761c127cc8de9cd941f41a0799529d51eff0e677d8735c94f849d"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/provider-pool.js",
        "sha256": "fd98702a1fe38b6680f89a302b2c8afc22f7382452c14f161f5543cdce8d4c6e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/repository-root.js",
        "sha256": "76cbcec57a8273ed2fb2931e9156edb310c97b5cb6d881016778f306ef414f07"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/resolver-context.js",
        "sha256": "af2eb4e725720e9527945e433151463e591735699da1fc2ce03dfd53c86b6b91"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/rule-application-context.js",
        "sha256": "bd56b086cc23a59e1120660c1ad5dd4d2819eec566afc055b80ecde2df8c962f"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/rule-controls.js",
        "sha256": "a1ecaf9cac620b20a9efe064f454aab134a351136693cfcba4f9e7410eff6765"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/server-effect-facts.js",
        "sha256": "b161aff168e3d36d5b425b4fd0b0e96d85a6336d4ae88e442882d61c22cad06a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/style-facts.js",
        "sha256": "8d9b9a1d8da45958507fc564b2b038ca56779a05125193733834b4d07a5d632e"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/style-inventory.js",
        "sha256": "6cd276473a5072d220fba1562546c893120946740ec88f61872fd270a3eb0a57"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/system-facts.js",
        "sha256": "670cccec49845790275198a3ab3403d54fe3c56729bd810b69702ba70264299a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/test-policy.js",
        "sha256": "e930874f04ff41b16bfe19b02e627cc8f37f0bf32d193f837f5da1df0c33b393"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/type-locality-ownership.js",
        "sha256": "5f69c653d56d8afb753384db977a1c5cd5100235bcf80256e4242a38cbe4fe01"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/type-locality-ports.js",
        "sha256": "8324bf970a847bf7ac68035928f5069e06c214d57ba7af3389246fd39e28a907"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/type-locality.mjs",
        "sha256": "18e975135a219a377f9bc0018e5e9750d39edc4da95b37b884c70a8c67b61ce7"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/typescript-paths.js",
        "sha256": "94a8bd2e6812bac0795ca7d1edb06ae1dda12a148256a2c1fe81efa8eff3f990"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/workspace-adoption.js",
        "sha256": "5750448904eeb42a7d072e12cc7a5b711c1ccbfdac3064a9c998e0e4ee878dec"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/workspace-imports.js",
        "sha256": "f83739ddf6ef37d5dca8ca841e0d48a5dd22084579fd141ca33fe27387872606"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/workspace-inventory.js",
        "sha256": "effb11bffec58bb4e2d18968784e9b8729f4d57f1c0b48e21413f1b35914406f"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/workspace-resolver.js",
        "sha256": "d18acc51aa11b16ffd13db0181512e2256850a5f39583cb84cedda995f276b3d"
      },
      {
        "path": "packages/analyzer/src/infrastructure/repository/workspace-tool-support.js",
        "sha256": "a64f991d0f09144f03deff0aa92ab4265474adc2bad91d2df2472a4d7e4b6f4a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/typescript/typecheck.js",
        "sha256": "7736971b9df905031dfb0c648cd9e07373ddbe7af152c697c72dbde4b8ebb5b2"
      },
      {
        "path": "packages/analyzer/src/infrastructure/typescript/workspace-projects.js",
        "sha256": "1c971db77d9155f1331dd687cd4a4fbc831424c94b9065dfbb89321b1a436621"
      },
      {
        "path": "packages/analyzer/src/infrastructure/typescript/workspace-typecheck.js",
        "sha256": "5c2e0a8279eb9e5c178a3ad257f855f3b3c79016e5ee593e334f4dbb662b970a"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/change-execution-lock.js",
        "sha256": "d23a571685af59410b22780037b68637e29ece48dee4ef98cb94a5d3e38f8664"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/change-execution.js",
        "sha256": "07795b7d2d3a6ed1782c67b72a5738665114e07a1c2391b72d2bc40b122621f5"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/change-journal.js",
        "sha256": "456cc647dcd17110fbe16ce2d8324ece5a95df0a53901ac5edf793d4f2d6614c"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/change-planning-operations.js",
        "sha256": "772da1dda56a88570a221e19bcf1de2385803f1959dd3395e78e911d66986480"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/package-creation-documents.js",
        "sha256": "31c6882583824cb159ac80d3fc6d92df5c2a0138fa15ba627670529d02abcb40"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/safe-write.js",
        "sha256": "2c968d382eb38a031819475b77c07a96e69106d2087a64465c94f58b3e6e4719"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/scaffold-state.js",
        "sha256": "84af261f4b76fb99b72337bb83409f5a9e9a826d88226ad6b8fd97606eafeea4"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/scaffold.js",
        "sha256": "1c03dc37a20e87896846dcd0b2bdbb7f48a0b32112146ef4f9db31e62d55f123"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/seed-workspace.js",
        "sha256": "8b7dfbd61811af6c69826dd4d3c3956bab507d4522d57b750f914f94727a5591"
      },
      {
        "path": "packages/analyzer/src/infrastructure/workspace/sync-workspace.js",
        "sha256": "c7122f461a0c22cd4dfac733bf5212ea92928b41f177ab7b75ea606b7369a22a"
      },
      {
        "path": "packages/analyzer/src/public/architecture.js",
        "sha256": "bcc37901a09f2a3db48cc9de319d532dd3e32722fd6cce910d6566fdfd187594"
      },
      {
        "path": "packages/analyzer/src/public/config.js",
        "sha256": "906875868e528c2d27d9c07af6d9f39fd7d65e1e738a8bc460e4f86bb5e5cccc"
      },
      {
        "path": "packages/analyzer/src/public/core.js",
        "sha256": "cf71c35d50f48c1e1f722aae7a9003a4ae7ad402320a466e7f61b3825eb6ee25"
      },
      {
        "path": "packages/analyzer/src/public/eslint-config.js",
        "sha256": "5aa858b52bae8f542b3fa587463d71d6161b174bfa614937d1d41ddda6808fe2"
      },
      {
        "path": "packages/analyzer/src/public/eslint.js",
        "sha256": "58ae2afcac2b98d715ae249160c7c47e55b66cf0fae17cc5e65e873bae3b29d3"
      },
      {
        "path": "packages/analyzer/src/public/extension.js",
        "sha256": "bb7d28eae74eed90a451890ad65493845f192dbce195e8b57a9d56b03aa925ae"
      },
      {
        "path": "packages/analyzer/src/public/index.js",
        "sha256": "5a9e52a8ec256f453498ac5c7ea91d5e99f12f071c5c3540fecd22b0f92733a5"
      },
      {
        "path": "packages/analyzer/src/public/providers.js",
        "sha256": "8bbfbc61b45e670eba5e47f1399e588eea0b23ca044e53dea2a0bbe03373e510"
      },
      {
        "path": "packages/analyzer/src/public/registry-browser.js",
        "sha256": "28e9085c65892dd1dc6d1271093507396ef606e34e2ec5801a772ca55ed99b07"
      },
      {
        "path": "packages/analyzer/src/public/registry.js",
        "sha256": "bad03b0519319620be6b05d7d242167f8027e15a185453a37b3e191d12250cbe"
      },
      {
        "path": "packages/analyzer/src/public/workspace.js",
        "sha256": "e94bf77e7fe98b15786ec3bcf42f22c7dc3373ed8211fce3a6d64a2c1cee502a"
      },
      {
        "path": "packages/analyzer/tests/analysis/analyze-repository.test.js",
        "sha256": "70b30fd806b05ad3d89c89aa8502a23ad6c51ccecf50f49c788f700a6d397483"
      },
      {
        "path": "packages/analyzer/tests/analysis/configuration-preflight.test.js",
        "sha256": "75b19a237ac5628a4acdc12c85e82492e4bdc30a577c0bb99ab1bd448e8b9bcb"
      },
      {
        "path": "packages/analyzer/tests/analysis/configuration-scope.test.js",
        "sha256": "05d1052eedf8c54108ae804991dfdd30dc1b6f69233ad4a84033be09070b3e20"
      },
      {
        "path": "packages/analyzer/tests/analysis/control-coverage.test.js",
        "sha256": "31986cdf65d5b32030cf40221fe62e30a9ed0e4bbcf94c8ebcefbe0490b740e7"
      },
      {
        "path": "packages/analyzer/tests/analysis/eslint-evidence.test.js",
        "sha256": "01c7837110f983665d5b6ba79b51b1ace0c30975c3d314bca852eb4f3943ea26"
      },
      {
        "path": "packages/analyzer/tests/analysis/execution-evidence.test.js",
        "sha256": "68ec61c81b4e217da05213302c3da930e33f1a92eae5d670e05f9eb62d39c5a7"
      },
      {
        "path": "packages/analyzer/tests/analysis/inspect-repository-path.test.js",
        "sha256": "b14a22e3461a7927098f2b61dac3889418c4de10551e45417d62d05219e828dd"
      },
      {
        "path": "packages/analyzer/tests/analysis/lint-diagnostics.test.js",
        "sha256": "d8f1d23b7f17055521507ba6579c032d9a5d26f89ce3a22ca847d7c89a458604"
      },
      {
        "path": "packages/analyzer/tests/analysis/lint-runner.test.js",
        "sha256": "0ea285c88dd05734e5a11e0bd9c4b1be40eb5361fd305ffce3a2b23a4ef41ea1"
      },
      {
        "path": "packages/analyzer/tests/analysis/package-inspection.test.js",
        "sha256": "d9562a060cae2df9af8e3a3222a016a900553a6e5b4fe54b382e848cdbd2787f"
      },
      {
        "path": "packages/analyzer/tests/analysis/r10-execution.test.js",
        "sha256": "0c7a74157f7ac1db7cd880c7fc461ce4c083c2162143c41dec39edc3b7bc9283"
      },
      {
        "path": "packages/analyzer/tests/analysis/r10-provider-versions.test.js",
        "sha256": "bb2c61ca156e01994c781ce6b04c54a6ba67a756eeeabaabc84917f8bdb25b5f"
      },
      {
        "path": "packages/analyzer/tests/analysis/r10-typecheck-scope.test.js",
        "sha256": "9fa2955f295a8650112916f31d4c6149f903dd674ab8de3b69225cbcd27e8177"
      },
      {
        "path": "packages/analyzer/tests/analysis/r7-eslint-integrity.test.js",
        "sha256": "f6bfb8371ab7f42d8f7db436ed647569322a962b6eece6999082e0c4b8a1afff"
      },
      {
        "path": "packages/analyzer/tests/analysis/r7-workspace-arguments.test.js",
        "sha256": "3a6e7d6fb2e5851f5712f3f90b51338a061d04073c7f574447eede1cee4f851a"
      },
      {
        "path": "packages/analyzer/tests/analysis/repository-decision-preview.test.js",
        "sha256": "09ca6f968457b76807497f7d4eed9fec550f233ab82051a14c86a4e7c6275b58"
      },
      {
        "path": "packages/analyzer/tests/analysis/selector-execution-evidence.test.js",
        "sha256": "335f1a618e2cc629d0bb7bfb65a6cc83735c7ec705f2709a9ba52191340493b6"
      },
      {
        "path": "packages/analyzer/tests/analysis/stages.test.js",
        "sha256": "690ba343ffac078b836d03a71005ac5dce2b627e9d26826134c2ab63149e91fd"
      },
      {
        "path": "packages/analyzer/tests/analysis/workspace-analysis.test.js",
        "sha256": "bad8b333626b8c6181bbec83d83903053a255e5db2d279aec99d28d5908668ef"
      },
      {
        "path": "packages/analyzer/tests/analysis/workspace-package-analysis.test.js",
        "sha256": "1ddce0ede221723de48b8bd252db6ed824accf0cf7fa67843aa6816f9815cea0"
      },
      {
        "path": "packages/analyzer/tests/application/repository-seed-project.test.js",
        "sha256": "ae8151ca3601cb1f3a8a8e8ecc7b5adbdae642e7606773476ab079a0477e0ee3"
      },
      {
        "path": "packages/analyzer/tests/application/seed-composition.test.js",
        "sha256": "b9001d4143b8217cf6dae305d97543a17dede306288c299b2ce5abcd7cbaec58"
      },
      {
        "path": "packages/analyzer/tests/application/server-seed-project.test.js",
        "sha256": "ee41ae0bf20cdf37545c1f490b7a5ea51718d2c460719adaa513abcf1a7da745"
      },
      {
        "path": "packages/analyzer/tests/application/system-seed-project.test.js",
        "sha256": "1cfd7f48de495c8e86e895e9ba4070109003ca097901415b2755a5d19567eaa0"
      },
      {
        "path": "packages/analyzer/tests/application/system-server-runtime.test.js",
        "sha256": "ff3d64a5a298d2f5e26a44e49cfa145330c2cb56c3f2b8e1dcd968722150df55"
      },
      {
        "path": "packages/analyzer/tests/architecture/analysis-scope.test.js",
        "sha256": "43c3a32e65167208624a3bef1385aa41baad00a91c0e84b75b9ef4d40fe3cc2b"
      },
      {
        "path": "packages/analyzer/tests/architecture/applications.test.js",
        "sha256": "7d89ba839aab6d4c11a8a095ac377f3cd056938a28e692544c2aa7c56541d0f2"
      },
      {
        "path": "packages/analyzer/tests/architecture/change-comparison.test.js",
        "sha256": "fbf9a65e9d5cd60ddf8fce1c1fb4abd9871adddbc94404e49ffc3a068c6759a5"
      },
      {
        "path": "packages/analyzer/tests/architecture/client-testing.test.js",
        "sha256": "3f351533bf66266e940f3408af3d8a3ccbab5009c844062397ae6426101e2569"
      },
      {
        "path": "packages/analyzer/tests/architecture/control-coverage.test.js",
        "sha256": "cdc2101345ec8295945812883f240b7ecf3e8e03285d365834a1092abd7afef1"
      },
      {
        "path": "packages/analyzer/tests/architecture/core-boundary-contract.test.js",
        "sha256": "6db4e81264d1c6756eecfcca7d0db006102c4150d8aea2f9a2590603f0bc7226"
      },
      {
        "path": "packages/analyzer/tests/architecture/decision-composition.test.js",
        "sha256": "962d1daa8e45eaef08ca405d5e700f3f8ccab943d6cfde8cf7cffcdac49b59f4"
      },
      {
        "path": "packages/analyzer/tests/architecture/decision-options.test.js",
        "sha256": "b546d67a4c40203c6a8307acdf005ac283b5c8d873192adea933c4a425e71fb2"
      },
      {
        "path": "packages/analyzer/tests/architecture/decision-preview.test.js",
        "sha256": "94a67a0b961cccdab62c891ebf6852b6b0e2cf9f87baf99b7b285b2c8b4c6ad7"
      },
      {
        "path": "packages/analyzer/tests/architecture/disabled-client-testing.test.js",
        "sha256": "c18c2baa93d5e187ea40aabda4ab3837707eb932581ab1eb033cb87b9207cfe2"
      },
      {
        "path": "packages/analyzer/tests/architecture/explicit-architecture.test.js",
        "sha256": "b6dfe4c385cf6d488a6deda62ef1a608994578d1d35d9f86ff5ffd98dc48bc9b"
      },
      {
        "path": "packages/analyzer/tests/architecture/explicit-port-contract.test.js",
        "sha256": "ef5a0cd90934798e538320a69a669555275a5ff5a9065c56fe38d2ac5dd1cfac"
      },
      {
        "path": "packages/analyzer/tests/architecture/external-package-contract.test.js",
        "sha256": "8f700608edfc5d3eaa4470107769d3c4deb8829cc183f74a68d7a0225888dfb7"
      },
      {
        "path": "packages/analyzer/tests/architecture/fastify-config.test.js",
        "sha256": "f03bf62898086f525c8fa2f2795104bcd16410f84b1ddad5bf667acb5382ff80"
      },
      {
        "path": "packages/analyzer/tests/architecture/fastify-contract.test.js",
        "sha256": "5477375722ba795b25d1e75faea2230b32d3474131948a01dec0f72c19b31e9c"
      },
      {
        "path": "packages/analyzer/tests/architecture/feature-name.test.js",
        "sha256": "768b3c14b9a6ca4d95e9a9760c329b9dc1a437ef1b5575a4ad62c9b7e7d504ba"
      },
      {
        "path": "packages/analyzer/tests/architecture/global-state-seed-source.test.js",
        "sha256": "1a29a425822b0e20c021e7ae22bc3c70368893b52947caeba94e76d2b6b0c768"
      },
      {
        "path": "packages/analyzer/tests/architecture/global-state.test.js",
        "sha256": "e588fc178f4d5b3e06f878788555441aa85b0d210bd7a86ec5ac117c13628ff1"
      },
      {
        "path": "packages/analyzer/tests/architecture/import-projection.test.js",
        "sha256": "31f4f906fc7918674ad458014554b7ef6def0c7f82b55008cc588903ea1edb60"
      },
      {
        "path": "packages/analyzer/tests/architecture/injected-operation-seed-source.test.js",
        "sha256": "9268ebd8cf1da16cad65aade3c2192a584338427ff0302de0794b7b4ab14a8fb"
      },
      {
        "path": "packages/analyzer/tests/architecture/library-integrations.test.js",
        "sha256": "07d53aee45cb982e582f0da69c1da76233f3f80c7e73699e45062bb61950ca34"
      },
      {
        "path": "packages/analyzer/tests/architecture/module-composition.test.js",
        "sha256": "0c146e2ad2544ce1ae18b06174a0738e1315e3ed2684f30e72ced33470c0d0fd"
      },
      {
        "path": "packages/analyzer/tests/architecture/node-inspection.test.js",
        "sha256": "f6ef246ebe2e19777f5325428414ea527a06ccd8fe244f8168e208e65bdf2f50"
      },
      {
        "path": "packages/analyzer/tests/architecture/package-contract.test.js",
        "sha256": "fa7f1fe477cfd63cbd2aa4f9d43947d70776a0dae4dca9fe47e92b2abbae82aa"
      },
      {
        "path": "packages/analyzer/tests/architecture/package-rule-applications.test.js",
        "sha256": "32f6126cca120e457a5e94d0d203062b22ffa2a8a012ff6e04f201707188a5ba"
      },
      {
        "path": "packages/analyzer/tests/architecture/policy-effects.test.js",
        "sha256": "9e2a578389bca03f69ea4f4aad021106726d77f027d6801a901e36a88e3dd423"
      },
      {
        "path": "packages/analyzer/tests/architecture/policy-inspection-context.test.js",
        "sha256": "1ade17a5280d60ffb0de8a5e0d9db8ae3dcb56ae1452534b4181a47e80f07f2e"
      },
      {
        "path": "packages/analyzer/tests/architecture/policy-model.test.js",
        "sha256": "63e96bb16828b59b17a2acaf5a5181c72b34f0ec2b037e227d2fd8239400ef79"
      },
      {
        "path": "packages/analyzer/tests/architecture/policy-projection.test.js",
        "sha256": "c5f51130d436c2f1841d1fe03009c7f8eb3bf4187551e02060a908ea945d3344"
      },
      {
        "path": "packages/analyzer/tests/architecture/port-adapter-contract.test.js",
        "sha256": "c7d976169b985f346295de6aa1bf50aeb46eb1550de4deb33e32a53a8575c521"
      },
      {
        "path": "packages/analyzer/tests/architecture/port-adapter-import-projection.test.js",
        "sha256": "dde11bade27e6323c6283326e28df000b01bb48693924dce96ba2a1f6648ff88"
      },
      {
        "path": "packages/analyzer/tests/architecture/port-adapter-relations.test.js",
        "sha256": "ede2d5f61b48041e9c4abe6b6d431e75f5734e51f0de07581d6afd5fa2eeabab"
      },
      {
        "path": "packages/analyzer/tests/architecture/ports-and-adapters.test.js",
        "sha256": "ad4aa2fb8fbeaaa54c2a43087efd8cdb695a068f5a98e4c55ae338ced4ec80b3"
      },
      {
        "path": "packages/analyzer/tests/architecture/presets.test.js",
        "sha256": "83228238499ad7f62505694d0131eee353695d497e1c38d0d6997600d29833af"
      },
      {
        "path": "packages/analyzer/tests/architecture/query-integration.test.js",
        "sha256": "3887e765708ccd3c9be0c2f32550038f4e57545948f01f847dc2ade938161159"
      },
      {
        "path": "packages/analyzer/tests/architecture/react-state-seed-source.test.js",
        "sha256": "95afc335c71469d6b3f4dee38dfb4d40cd38fa782a6dbf2579fa648f2242fac7"
      },
      {
        "path": "packages/analyzer/tests/architecture/reference.test.js",
        "sha256": "f08e28b212f00b207155e7f883278f1fcccb09bb9a0cf2640c0906b963d037e4"
      },
      {
        "path": "packages/analyzer/tests/architecture/repository-config-schema.test.js",
        "sha256": "629c0d977787c99140ef05d66193340f237b8af3ccafba97d3d4a65a1bd9362b"
      },
      {
        "path": "packages/analyzer/tests/architecture/repository-model.test.js",
        "sha256": "e44f6887bd7bb373921c5bad1b24b86ec6d4fc5e27a5a14a05ece88168f916dd"
      },
      {
        "path": "packages/analyzer/tests/architecture/repository-review.test.js",
        "sha256": "217c86001f09a08c47cdd5ba5efcd2abc99bc6073d2cdd3933920c05c118566a"
      },
      {
        "path": "packages/analyzer/tests/architecture/seed-example-identity.test.js",
        "sha256": "13f858748f00f4926f195023497137b0d079af5ebf4a7700d3690493f53445af"
      },
      {
        "path": "packages/analyzer/tests/architecture/seed-plan.test.js",
        "sha256": "26855ee6988bf4cd235c8e27353463599da461ce783507331a816555ed8f6f8f"
      },
      {
        "path": "packages/analyzer/tests/architecture/seed-presets.test.js",
        "sha256": "2d304b80c69431c7ba6ca00a9201c112fb4dcf331abd94e027fdd8fde627c263"
      },
      {
        "path": "packages/analyzer/tests/architecture/server-boundaries.test.js",
        "sha256": "e8a7ea147360e32ef0b55326cadaf035a84516432940102b85a88d37953adbb8"
      },
      {
        "path": "packages/analyzer/tests/architecture/server-inspection.test.js",
        "sha256": "f98e0662955c2ea7b94a13f99b1b584ab1033a3619c36f9e5b99f190819382d5"
      },
      {
        "path": "packages/analyzer/tests/architecture/single-repository-model.test.js",
        "sha256": "624c2b7dd7321f138062c0e9b98d1d63f23781ed1092a50e80c48c51ece3d6d2"
      },
      {
        "path": "packages/analyzer/tests/architecture/state-contracts.test.js",
        "sha256": "d7dd5b0a80a2d8b373bbe0947432f7b49670f39dc4a034f9245b62a2ce3f9e2d"
      },
      {
        "path": "packages/analyzer/tests/architecture/state-layout.test.js",
        "sha256": "bcaf8c59314c8051cd9e78e8ce6fb4e0a1696c318e22e66e2969a59a0e195e81"
      },
      {
        "path": "packages/analyzer/tests/architecture/state-policy-projection.test.js",
        "sha256": "dee2aa7417d09f6093b8d007355069868cc32e403d7d027d08df2177a7a881bb"
      },
      {
        "path": "packages/analyzer/tests/architecture/style-architecture.test.js",
        "sha256": "317a3cc8a9a9f9848a98ce8f918255052df2e00afb86009c8cd9a4a45f93d5b7"
      },
      {
        "path": "packages/analyzer/tests/architecture/ui-local-state.test.js",
        "sha256": "545b7dac995932db53a05ad33d632630f4a6491d3f195e235c1ad7cd2797a144"
      },
      {
        "path": "packages/analyzer/tests/architecture/ui-model-enforcement.test.js",
        "sha256": "f5e065239b8377dbe60182bac57aa95befc50415d05b16f301c32ffc44f95499"
      },
      {
        "path": "packages/analyzer/tests/architecture/ui-model-layout.test.js",
        "sha256": "aa4516ddd47090218d7153c5bb5f24b7f2869da63d0bbab9f90ca347f4226552"
      },
      {
        "path": "packages/analyzer/tests/architecture/ui-policy-contract.test.js",
        "sha256": "3d99ad4d0a718c695ce8bab0d9c55e0e5f9dfcd14ff22b753fc5f878e4de4454"
      },
      {
        "path": "packages/analyzer/tests/architecture/ui-policy-enforcement.test.js",
        "sha256": "0bb1bda27f1c9fe9dccf493f72be090aa242e8c9dc81a1f45995d15b7ecfa62f"
      },
      {
        "path": "packages/analyzer/tests/architecture/ui-state-actions-seed-source.test.js",
        "sha256": "03dee3d7bf47e9ace8221ab2e34738225a1d31c615682daa52f9340ded522307"
      },
      {
        "path": "packages/analyzer/tests/architecture/ui-state-actions.test.js",
        "sha256": "43ba446283b94f859c9f1bac481efb6334663638cb7d2afa179929c29dea2d28"
      },
      {
        "path": "packages/analyzer/tests/architecture/xstate-seed-source.test.js",
        "sha256": "2c991c473ce35917317cff4a2d770ef17b5a763ff099852c18ac579397aa57e0"
      },
      {
        "path": "packages/analyzer/tests/architecture/zustand-scenarios.test.js",
        "sha256": "bac89187741d179fa8cdddc656456a22785d6aa5678e95a34e145ab4522aba77"
      },
      {
        "path": "packages/analyzer/tests/architecture/zustand-seed-source.test.js",
        "sha256": "bba4682c24b40fe5945aa7a728fd441412e7bb5dd6b7ddb96c0aa69eeeec5073"
      },
      {
        "path": "packages/analyzer/tests/changes/application-architecture-plan.test.js",
        "sha256": "76b57851d62a84e731378d2c99d374aa1be60e29e8be0f92c94bfb505945c973"
      },
      {
        "path": "packages/analyzer/tests/changes/application-feature-plan.test.js",
        "sha256": "882f4bd595810b2b7c0addc973148493ce6a0b16602e18007ca383a92ed883b8"
      },
      {
        "path": "packages/analyzer/tests/changes/monorepo-additions.test.js",
        "sha256": "bb9726dc3a756cead7f067c22bd57190e0ea7f9c9ac392a427fc06f2c659ff9b"
      },
      {
        "path": "packages/analyzer/tests/changes/monorepo-contract.test.js",
        "sha256": "c56ff02d65ee51a96237ff86774122a26a25b4604cccc352dac410880e13852a"
      },
      {
        "path": "packages/analyzer/tests/changes/monorepo-migration-recovery.test.js",
        "sha256": "593b1bce04e6f3e9323d5abce250bbf8d1d46892e74124d45d5374c0a1012fcd"
      },
      {
        "path": "packages/analyzer/tests/changes/monorepo-migration.test.js",
        "sha256": "44d97aa3081a5acaad044d6eb940bfe2cc5222dc83f445e6031ebdeee1101da6"
      },
      {
        "path": "packages/analyzer/tests/changes/monorepo-testing.test.js",
        "sha256": "3686a317ff2a22fd1a951b66f85774f2e167af3c762e55d0297d9654701a93e8"
      },
      {
        "path": "packages/analyzer/tests/changes/package-creation.test.js",
        "sha256": "c9466ac4f4e94fdb4748dc8fd5b873b0e0900e02190675f3514ab7f6884153aa"
      },
      {
        "path": "packages/analyzer/tests/changes/rename-owner-documents.test.js",
        "sha256": "437c760c0315e9b640a3461360ebbc7fa2dc3792d0df0c797d912894ff114ad7"
      },
      {
        "path": "packages/analyzer/tests/checks/extension-check.test.js",
        "sha256": "6d94448c1050850c5c55ab62bc5969946c5a86e09c112802164734d978e4ec13"
      },
      {
        "path": "packages/analyzer/tests/checks/type-locality-ownership.test.js",
        "sha256": "c8fe7e90a1de102703f4e1bd6b5296df331276ec81af8a83413c933e27da1bd3"
      },
      {
        "path": "packages/analyzer/tests/checks/type-locality-ports.test.js",
        "sha256": "b7af5c2d31538efa44daae2c855a1ab109e59a4ed41498fdfc59028786b19a38"
      },
      {
        "path": "packages/analyzer/tests/checks/type-locality.test.js",
        "sha256": "22cda88a31abc493bea6a1cf8d3eb3e0a1dea76bb09237f49beb48773b249578"
      },
      {
        "path": "packages/analyzer/tests/config/configuration-isolation.test.js",
        "sha256": "22641fb8482cc4f562ca6195d826d2692e645a490e853b22f4fc8e3ba9f45637"
      },
      {
        "path": "packages/analyzer/tests/config/controlled-boundaries-cache.test.js",
        "sha256": "d467c50974cd1b4fd2fb32bc09cf0c29d72b45674d5b7bd7111845f1d21249c6"
      },
      {
        "path": "packages/analyzer/tests/config/core-boundary-controls.test.js",
        "sha256": "319309c947f438c1b0719539d7bd6bbddcb53c8acdde16d548cbc4350ef827ec"
      },
      {
        "path": "packages/analyzer/tests/config/create-config.test.js",
        "sha256": "3c62880a9db907b2c33d84963d3642102b91869ef0f55b8dd9442ff299e8a7a2"
      },
      {
        "path": "packages/analyzer/tests/config/eslint-architecture.test.js",
        "sha256": "91308ee55118c72a86152f62a7f38aa0e8f5d7add84c1c6d22980af496553d8f"
      },
      {
        "path": "packages/analyzer/tests/config/eslint-ignores.test.js",
        "sha256": "6dfbd28161cca55718ea88ea3735f1ec5f5dfe95e07908d5d623055a0e85e892"
      },
      {
        "path": "packages/analyzer/tests/config/explicit-config.test.js",
        "sha256": "e0665413c0ad339c8f75b42bf05adb36fd1c58d43e67a89e1a6f128fd6f43865"
      },
      {
        "path": "packages/analyzer/tests/config/import-boundary-policies.test.js",
        "sha256": "31113fd8e6f2da7ad70feac43a9873925f01c91b37c73193a32d9cb37f79ac5b"
      },
      {
        "path": "packages/analyzer/tests/config/library-rule-settings.test.js",
        "sha256": "22c2b3b689ebfe1ceaa24a319434a173da0be2d7d2f1d9781d4a103d97079000"
      },
      {
        "path": "packages/analyzer/tests/config/load-config.test.js",
        "sha256": "41dcbe93cfd94dcaba7ac5e71a476a7065899b722d3fba930831990d3a0b4e9f"
      },
      {
        "path": "packages/analyzer/tests/config/module-alias-boundaries.test.js",
        "sha256": "3ad72a8672670196391cc9292463d47379c242c8b167f67cb5c36f4385a77b5a"
      },
      {
        "path": "packages/analyzer/tests/config/module-policy-boundaries.test.js",
        "sha256": "a06026b1a83aeefd0b354f91ff623289a4ebbc45890db108f6654a6aa276f9ee"
      },
      {
        "path": "packages/analyzer/tests/config/new-rules-integration.test.js",
        "sha256": "5bdbf7cd7e3320b0a05a7818b0728b7250fd4e40bf7f6595e6d3feb870ebf6f4"
      },
      {
        "path": "packages/analyzer/tests/config/public-api-rules.test.js",
        "sha256": "9014f253149d445eb799083e0f8eb6791bdef46039a3b39c7490497fedeff4f7"
      },
      {
        "path": "packages/analyzer/tests/config/public-api.test.js",
        "sha256": "cf3a04b3058ec90fb00eb8b4e24711e6dd2d75597e5fa5ec7f8169d3d463c9a2"
      },
      {
        "path": "packages/analyzer/tests/config/query-eslint-config.test.js",
        "sha256": "286f4740477e12174d934ae49ddf836cab9d1495fc26d53423df100f9c3bbc76"
      },
      {
        "path": "packages/analyzer/tests/config/r7-tooling.test.js",
        "sha256": "bb3e92a8a8bb9fb5eb898074f01bf19866d2108cd35c0c8f3384d7e0d40e7ecf"
      },
      {
        "path": "packages/analyzer/tests/config/react-hook-rules.test.js",
        "sha256": "69e61e77a3393611ed4c716f002f66f006661f501548b25cc7cbb38eab5574c9"
      },
      {
        "path": "packages/analyzer/tests/config/react-tsx.test.js",
        "sha256": "46f6136aefad3698ebc2c6c338bf557fe13fa3c8239d116d30396b4384981812"
      },
      {
        "path": "packages/analyzer/tests/config/reference-boundaries.test.js",
        "sha256": "8d6cd703ca60812d386d577a6857d19cecf57a175d12882706742bc56cffef25"
      },
      {
        "path": "packages/analyzer/tests/config/rule-controls.test.js",
        "sha256": "712c6ff8d9314d6e2808bd26453b5e5f91e637fb59f4c6865b41173e3e1a3a00"
      },
      {
        "path": "packages/analyzer/tests/config/selector-atomic-controls.test.js",
        "sha256": "6f8bd825b6a580e7c0059f13d300d07f453c5190a72968b9c027edb547480ebe"
      },
      {
        "path": "packages/analyzer/tests/config/shared-boundaries.test.js",
        "sha256": "9a7a988e7f00d26f7e0cd91ca5f07a73ea3c45f45ea1ad75988177ee97972d60"
      },
      {
        "path": "packages/analyzer/tests/config/source-module-extensions.test.js",
        "sha256": "7dd94c1458d7c88796dc222c1d157dce90900711424c450f0463c35313a95e7a"
      },
      {
        "path": "packages/analyzer/tests/config/state-atomic-controls.test.js",
        "sha256": "85d9be90322d240d97abd1c60d783d12f67fd7755d3bbbf5baafd4f944a523af"
      },
      {
        "path": "packages/analyzer/tests/config/state-contract-settings.test.js",
        "sha256": "c9f229d63dfe52d763547ce7709f69a780ad12c4e66efa50ac200b1020dc710e"
      },
      {
        "path": "packages/analyzer/tests/config/state-contracts.test.js",
        "sha256": "49b2b40b6b83e45916c7bd1839c2c87401d60366af946a4a15b0ce86edc446c9"
      },
      {
        "path": "packages/analyzer/tests/config/type-policy.test.js",
        "sha256": "e5c4bfeb3d5e8eb9fd1e01b3dcb47777b0e462f98179b374d565075cdc859113"
      },
      {
        "path": "packages/analyzer/tests/config/validate-layout.test.js",
        "sha256": "3df40bd898478850e4b7dfc4a021edd63545ac7bb7a9fdf510ce36090cdf2466"
      },
      {
        "path": "packages/analyzer/tests/config/vitest-eslint-config.test.js",
        "sha256": "411eaa0041a9a009d56e7bf1b333a9125c7e910eeb6140fe3dad53d1456ae983"
      },
      {
        "path": "packages/analyzer/tests/config/xstate-eslint-config.test.js",
        "sha256": "3c0767ded5bf411e6827bde096a55fe35418c7b7c26c5659a6472aecf52d70e0"
      },
      {
        "path": "packages/analyzer/tests/config/zustand-eslint-config.test.js",
        "sha256": "813cd99480f20c755126d5495a979924af7399ee56b579d90ae167793165f814"
      },
      {
        "path": "packages/analyzer/tests/contracts/config-example.test.js",
        "sha256": "bdbb3d247171a6273a7832cab42104cad270d07042c309f5c1704aef567e78ca"
      },
      {
        "path": "packages/analyzer/tests/contracts/eslint-integration-descriptors.test.js",
        "sha256": "c7ba96581239621fdb6df2145ac48154973a954e375e5865498ba805ba145843"
      },
      {
        "path": "packages/analyzer/tests/contracts/lightweight-entries.test.js",
        "sha256": "b017d5c5719bde5f29a7c2b81fca0152c2bd2ac5a01548f811fba22539d9bd98"
      },
      {
        "path": "packages/analyzer/tests/contracts/projection-baseline.test.js",
        "sha256": "fd8d4c78e20766831b027ca440f3173645a2c7089e99d98f3aec4c3ac910b5db"
      },
      {
        "path": "packages/analyzer/tests/contracts/public-api-contract.test.js",
        "sha256": "06d4074715c2c8896fedbcd3962e630deed6bf036b7f27eee38c48e84bb8c0a6"
      },
      {
        "path": "packages/analyzer/tests/contracts/registry-baseline-stages.test.js",
        "sha256": "c94e018e78048e88fd7a455a21a0cc36c33987e4da97944d78915c0db4e455fa"
      },
      {
        "path": "packages/analyzer/tests/core/diagnostic.test.js",
        "sha256": "9e956dce29aa9dfdba89381c0b3752d8102b19b1a65ff1f7fd7d141c7a611561"
      },
      {
        "path": "packages/analyzer/tests/domain/architecture/package-contract-graph.test.js",
        "sha256": "d74a2c5033741665308d13f50f1f608c86e7a0c7be4453c710885a12a5ff38d6"
      },
      {
        "path": "packages/analyzer/tests/domain/architecture/workspace-graph.test.js",
        "sha256": "37641ebb82b8347e215e2fa4c656a9b0cfee80f4c6dce7f2c0d4e737c27e4f27"
      },
      {
        "path": "packages/analyzer/tests/domain/diagnostics/deduplicate.test.js",
        "sha256": "894eb6b9cac7a5ff032e3d55eaec7e781459431ad868e8f056bd4d99b195f4e3"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/change-policy.test.js",
        "sha256": "3065f9ff159d139eea0162e6832be5f4aca8ebfcb3d0b717ab0c085479aa2e83"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/id-map.test.js",
        "sha256": "66f9102122546c318359deadfbeef4fcd4aa20829d9f3b5c875b999cbc041238"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/application-to-infrastructure.test.js",
        "sha256": "5dbbe1f4c7f26ca8704ac5d115f0156ef295efb6695a168630ae44adb9525828"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/application-to-ui.test.js",
        "sha256": "a0886c24a46478afc73009951fd2cb6d45908233af9bb6f6d385dca1f5620457"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/boundary-successors.test.js",
        "sha256": "2b4960219841fdbd7a5683de130711d181852f2929210e261d2a65eddd096370"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/cross-module-deep-import.test.js",
        "sha256": "cdd02d519df291231e8e2a8ea5264df6d014945eb3353e3c106fedf6b0efda93"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/domain-to-application.test.js",
        "sha256": "371fa6900e3d9d69f44650c04903a1cc622634b6ca4d92dbd818947b634e73cf"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/domain-to-infrastructure-framework.test.js",
        "sha256": "8c8d1b55ee6f94982cbbcc4d7b55239a46fd53e40f00170af1ba039453a060d7"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/domain-to-infrastructure.test.js",
        "sha256": "8f9b72916e63a2ca6b263ddd67d4a129bd11eff73809bfe332bb99e8a8d407a1"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/domain-to-ui-framework.test.js",
        "sha256": "eca2ca905517866f134f8997f23b969e95d98dce3499fbc09dbdc555a38a5b72"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/domain-to-ui.test.js",
        "sha256": "525907feb79ce99e908c7b8fb1de0869121d472a83b0413445a95c32a2c016bc"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/explicit-port-dependencies.test.js",
        "sha256": "666e9f3c5030a2a8f361fa968ee9ac0e50d7c2f86738cca7170311f36ad6fb87"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/fastify.test.js",
        "sha256": "7962b185e74f92cbfb06aac167c4ce61c00c0fef410c615d48846e65280ca7f6"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/forbidden-package-dependency.test.js",
        "sha256": "f9af146cb49237113b089319e332c9aa734b9642c4dba313c729a9882927163f"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/index.test.js",
        "sha256": "8f096e9b9d941e94dfcce315281b5e84ce36ca301afc287672b9142bd11c8861"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/infrastructure-to-ui.test.js",
        "sha256": "993a2afe72380b8ce469862d512a14a63cfbce437e33ca3661601e98db20205b"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/inner-layer-to-composition.test.js",
        "sha256": "73361f72ebaf1ad011bd1619bbc4bcfed3109d08273604066823526b59572563"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/internal-re-export.test.js",
        "sha256": "630b56babaf97670f1c44c9e7a9537f5de63a777e1075af0cef6ca3ec14c053a"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/package-contract-boundaries.test.js",
        "sha256": "829557c90a5b9cf9b6a1ee55ca62bf97a8bdaabf900fcf86567643c4e847b410"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/pass-through.test.js",
        "sha256": "333a08dedaf51ed7e031724b0b732e038ddaeb1a6b46b7440df3fa630d8b93ec"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/port-adapter-rules.test.js",
        "sha256": "750fbcabae1fa2f3e1b753ec60f43eeff815bde449b4f6eecf14b5ba734b61c9"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/private-infrastructure.test.js",
        "sha256": "a9c4106ff913c8539f4231594fe16ea867e0da3cda0004d43eda4f4df9aae327"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/private-package-import.test.js",
        "sha256": "c2be4447623e2f6a2cad9d3f17b6fdde06e4c94b4cce7e43167a2f37c5f72120"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/production-to-tests.test.js",
        "sha256": "f7460b32dd644e6098d47f5987fea14676d7db16dd45df5020302f3c66d959ec"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/public-api-export-alias.test.js",
        "sha256": "71dcc315b60489faee6e57738b380e8d55f506512581541a204a66eceb615e6d"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/public-api-wildcard-export.test.js",
        "sha256": "079ff124e45513357643ae1bbefc808ea2b8ab8c50dabce8c448255c57fb9307"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/public-infrastructure-export.test.js",
        "sha256": "1c34f378504775f04e7e6ceca0c6fbebbfae1a3ef94cd28712535d6979876f77"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/self-public-entrypoint-import.test.js",
        "sha256": "4bc0ed22ecbd89d39b75a4e606b4eb3244640a5b172a7e0a36ed5961038389d6"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/server-boundaries.test.js",
        "sha256": "af53f155f39a9ec950b8f75d76e047ed76ed97fbc1bfc426c21f30a56b90c720"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/shared-to-app.test.js",
        "sha256": "71d52727b823ed6dbda7761c81477891a5c62bd2581eaf3253d9de79c0b698d7"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/shared-to-feature.test.js",
        "sha256": "2f2aab74243e5859e80ccf578c6153feb62994c8e45b4b3be36dd4bb59543de5"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/state-requirements.test.js",
        "sha256": "83ed767264c7d34cdc015fcec5a7f44a8593662874bd618e912ec77527a0f498"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/state-selectors.test.js",
        "sha256": "7b7244533a3a7b63edf96650a4a556109313fbca3f7912598231f619e2f38f86"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/style-policy.test.js",
        "sha256": "50bd6f0bbc1ab595289e69ce1813ff82cfec5100a6c69c663c650bb7778d7bb5"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/system.test.js",
        "sha256": "ee1fab7f58f9fd743c2d4ca64c425b44ed67abec293120a4d34b16fdc037080d"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/ui-hook-placement.test.js",
        "sha256": "d90de29b1e658f1b7ceb3d775580ba9c31fb508b01bccca0288bf8247bd9665c"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/ui-model-placement.test.js",
        "sha256": "1964f7a29f286ed51befefb8ed9a57a29fb5655f608b2b8ae127eb548b91c895"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/ui-model-purity.test.js",
        "sha256": "8a4aeb72921887ed379d7b3acb57775b28b3c48f0585c01678666d2524581513"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/ui-to-infrastructure.test.js",
        "sha256": "a66b4da8a53bac86715d048c51baf16ae82bda3c963c200d03658a0980c53ad6"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture/workspace-graph-boundaries.test.js",
        "sha256": "2ac6801d3f0fd1e34f7603a63628a42e485aeda7ddb666a0079cad79f71cf6d3"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/architecture-metadata.test.js",
        "sha256": "0c7ff52c1712c1e87f64694de99e4ae49900f3f1d67550001782f524b1263214"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/define-message.test.js",
        "sha256": "601aeae553f0c3eda7b409fd5d821bbbfd151bdfc40f761e564b37a1f7e71712"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/index.test.js",
        "sha256": "6aa927e402865944be6ba4206d86a4c716f815000f6b349d296b0cf5a8807e62"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/inspect-rule.test.js",
        "sha256": "0122e51d140992a1fa67f0538df73c888ac5bb799eab4d76963bfb5b7c2bdfd1"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/message-registry.test.js",
        "sha256": "6fef057545dd6f4b47a9b8e9586e356cc204f4794a2c9238ef7955e37a3570dd"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/parameter-schemas.test.js",
        "sha256": "7120cc11d36b7cb3fbdbff8a0fc286dff76a782f5868d1e4b83908c5aa3a1a7f"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/circular-dependencies.test.js",
        "sha256": "1b789f46a4fc8f756944b202163cfaeea833e3b6c87d7c481fa5ede64f97032f"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/duplicate-exports.test.js",
        "sha256": "440c5aff3c71803773cf363e6d456e4f8d54c4603a361903c956e78c9bbed705"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/index.test.js",
        "sha256": "b5704bd8eb00bd9044240726e6ed4cfcf99cb1aae31e84fea824b083a02f5f63"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/library-dependencies.test.js",
        "sha256": "a38d445a213f2ccddd8000f9ed13297c45a9cfd0d2626e3e988ad56a9d78eb19"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/production-dependency.test.js",
        "sha256": "35fa2e53d756921189d7e9249cdb9df9136cbbfd02e55aaa9296ee6656dbc743"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/published-types-dependency.test.js",
        "sha256": "8aede1cc5a8b254207abdb060fdc1ae00d905bae2fa898fabce067d23f793774"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/react-platform.test.js",
        "sha256": "b8f480085f8f57bee9554a634c0ce8a445aca477e03caecf4ad208d6d1b1703e"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/reference-structure.test.js",
        "sha256": "5442020670c6db60b7da448f18843ac36de909f0ff8436773e8699d573532335"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/source-directory.test.js",
        "sha256": "41187a3e4b4a04c3c7dec837700b4a0c08fa43eef5d55613a04687fea1eff0a5"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/typecheck.test.js",
        "sha256": "b9155b58ff4dc00b49cf6d58d022f7b628b220970d89a527fd1c8038d11348d0"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/unlisted-dependencies.test.js",
        "sha256": "dad047433b2db174bc1b60ec2f35a064461422d08a5b2844669029b10c2879da"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/unresolved-imports.test.js",
        "sha256": "03891268a08b81dd149cc28023381d658c24d868d7cd2d9a14852cd02ad08bdf"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/unused-dependencies.test.js",
        "sha256": "b1b1776ac4e285552be0cfc75590e67239a111f1594ee446d76dba7dbcae200f"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/unused-dev-dependencies.test.js",
        "sha256": "a71072cedb312d5abc10f8619310c3d49a603eca0176987daf7ab35924b34319"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/unused-enum-members.test.js",
        "sha256": "b8312f8bcb56c9c6fdf8f92afff6b0003c6b65d41c4b3445265bf8e2dc8dbc72"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/unused-exports.test.js",
        "sha256": "e7d09afb7ab755dff16cfb4b6a5df1471e9ed0086718094cd9bfb31d1106e0a5"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/unused-files.test.js",
        "sha256": "29174ed5efb0414eec7c4e4d57c93dee5233e2f3a14e24b44bfd6483b3c6be8e"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/project/unused-types.test.js",
        "sha256": "be016e7cc81ace32632682aecc3e87f932552cdac1fd5ac76a9145b43c80fddd"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/quality/file-lines.test.js",
        "sha256": "08fa8f60d539c8555864f54436efc0d7aff7a5c6cf11e5ecb4383d439556c86b"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/quality/index.test.js",
        "sha256": "76693fccb494010b5daf9090960f6c673eced7d4075235d07cf4c57ff906cad3"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/query/exhaustive-deps.test.js",
        "sha256": "3f80e8b1f5b2fe8a2eea4b50fc8336585aeaf1a026d689e6f18054359e271a2a"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/query/index.test.js",
        "sha256": "6af0241af0a8bf2f6ca415fa41383a1da53ce68fe9db19414e87b895fd649af8"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/query/infinite-query-property-order.test.js",
        "sha256": "f9a6104d1400eb690ca87dfed5d2378f65e2dd98cf004e56f5a4402bf5b75438"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/query/mutation-property-order.test.js",
        "sha256": "0f246a1be1331a6c2399ff6254191589d4d1e1700563ca905f0a0c5a4064671a"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/query/no-rest-destructuring.test.js",
        "sha256": "c9d928a0cd4417bcdfabd506ec3657433ed06587423eca97f406acdbbc7f6f5f"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/query/no-unstable-deps.test.js",
        "sha256": "c8c9ee9c6e28c93ac492ff9a2485185f295529328a62b36433ae93fe6c6336a1"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/query/no-void-query-fn.test.js",
        "sha256": "ec82cbe614aecd57ab5250794bebba1297144054ec43165a1fd0bf211879ba08"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/query/stable-query-client.test.js",
        "sha256": "51b9096e681e90c0aa1efde01ac3660a9ffadcc49b083f1ab13a9d4b831cb665"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/react/index.test.js",
        "sha256": "e7f38770bf78b637af3dc30737617d81db1ab9477820f803b202cec6d3e5a3e1"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/relative-imports/index.test.js",
        "sha256": "4f330a413e04f03021c06c5ee4ae6742b87bb2aef774513e08751eee27e5af1c"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/relative-imports/missing-extension.test.js",
        "sha256": "9c3a46171fd2da9e16587d2c20ef916b06925841a79737f248d8016e4040d7eb"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/relative-imports/no-relative-internal-imports.test.js",
        "sha256": "49a6c5a703825df3441505f7cd8124ce22ca1f3438b2ce7588a5c2de131b7300"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/rule-contract.test.js",
        "sha256": "a0821d03de317e3dbe71c74d4fa47a21b73b119f7825c49f70d4079567535a67"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/tests/client-testing.test.js",
        "sha256": "36b522fbf08baa0d53f039214c03ada930e6261b515b56b81c2aba9c2d2fe375"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/tests/cross-module-private-import.test.js",
        "sha256": "d3755a2da5a762f445d460fda34f19b50f8cacf1b77abd33b17456d3a6e14377"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/tests/index.test.js",
        "sha256": "29cadd5aa9b3a040331bbf5b2ace187fc5a71797eece39b7c02fa812052d6c0a"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/tests/test-only-public-export.test.js",
        "sha256": "35a7cd3ae1d0deea190498194aea1835d1147d5b4c161612277f0bc0002cc433"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/types/exported-type-outside-type-file.test.js",
        "sha256": "7a1d47ef1303eb76cb28ec04f23b3620fe55cb1f55f691f50c5abd81545dea3c"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/types/generic-types-file-name.test.js",
        "sha256": "830965cc577fde007026fe20c8a5e4960a6c5c2dc8813efef4f9485ef396ac6c"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/types/index.test.js",
        "sha256": "116055aabaf60120cfca700e6cb6d6f82b5ec7fe7065434e3d59e2ba340ce373"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/types/missing-type-export.test.js",
        "sha256": "38963aad64f87056a4862b17f3c9ad5475b057ffb81a3adff0169b095a98fb4c"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/types/runtime-construct.test.js",
        "sha256": "65419882af37eef56086bacaec78c4ae248b980e68cffa091d99713fd8ae8835"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/types/single-consumer-type.test.js",
        "sha256": "7344f20cbc3638172a49dbc2d5cc2f2ab84f2188ce6fd3cb412727a8a4d4b46b"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/types/unnecessary-type-export.test.js",
        "sha256": "c572cfaf8a95d4c0bebf70e1a101eb34bb961eccff3303856c2882a874787a2e"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/typescript/double-assertion.test.js",
        "sha256": "c76fe7e542fb04c97c402c4a9aab64b45ae344c6b6822a69c44fe1b4426935ca"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/typescript/index.test.js",
        "sha256": "2616862e60ba2e222466bd95ce3559211413fb8d673b1496870edde5caad8696"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/typescript/no-floating-promises.test.js",
        "sha256": "0f8162183760f68e3f82db6a04df84ad06a491453d34a3fcf7d5e5e84378d2f5"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/typescript/no-misused-promises.test.js",
        "sha256": "43e80447d41ce0babf15fadc70b13b02e24a41f64112e47e53147b3f73db4ca8"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/vitest/index.test.js",
        "sha256": "b9beebe7492620f62cc232161b01d7523572e3a0eb1a8d191138435b127a7b3e"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/xstate/index.test.js",
        "sha256": "b4d88a8934d118d37b3f713b313232086180c986b2896a00a82b9131ee9977c3"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/registry/zustand/index.test.js",
        "sha256": "30de7f4a75469512587fef3950ec2789e7240c2fd384489341a21c0e3d2f9622"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/rule-applications.test.js",
        "sha256": "1d6ee5daf75226644e7d3e997acfc54f3623ebbc2cca3e12f054b22eda3b80ba"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/rule-controls.test.js",
        "sha256": "5aa1f7d6065c22b82bb819051bf0e84f12208966321da0fc339518495b61507d"
      },
      {
        "path": "packages/analyzer/tests/domain/rules/schema-contract.test.js",
        "sha256": "b94df7b979cb7afe8bec003df39ed028fde0cc7d87a5be0fe48177294ea3e981"
      },
      {
        "path": "packages/analyzer/tests/eslint/r7-plugin-matrix.test.js",
        "sha256": "f33f33317ed0065d211ee4a4c615f6b3f9d199e669a397721c7c79e2fc98ac1b"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/core-boundaries.test.js",
        "sha256": "82e78111bed4d1dca97aca927e970a3d076daa3bb2388ecc5361018198dd5a41"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/explicit-port-dependencies.test.js",
        "sha256": "373104d45f44b24108acebe5cc8555c12e8f86759f2b6e6fd58abfbd49e9034c"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/global-state.test.js",
        "sha256": "4b84b61ff3163cde73010d5c68c7ca8fc138fc584f1cf6c1b16eedbda59a5a9d"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/library-boundaries.test.js",
        "sha256": "5e3ad85aad58855cb055352a76e645622082fa6cd68b6098f86fa8bbca6faedf"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/no-internal-reexports.test.js",
        "sha256": "f8f3f7341c3d23e473e348da78b2cb53aeb691a09bd07ea5c0cefd81189fe007"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/no-pass-through-public-api.test.js",
        "sha256": "4616710bf0102a6404984b8bb10f187a0999e38f9773eb641251005ab11fc254"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/no-public-api-export-alias.test.js",
        "sha256": "dec02d60e28235788d864c0d3cc01f29c0916b1543db055e8e8157b42ee20985"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/no-public-api-wildcard-export.test.js",
        "sha256": "1a2d21417df80a959529bd067b7c16268cda7f31b7cd6ecbf841ec2665c26e6b"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/no-self-public-entrypoint-import.test.js",
        "sha256": "1f65b1376b86fd6e5741d2276e99003489707d50aca2280b32e5980fc22596a1"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/package-boundaries.test.js",
        "sha256": "5e7211c31265c443908eac320f477a617e153542ef7658e587e2a8f413daee45"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/port-adapter-boundaries.test.js",
        "sha256": "54ccc0f26da4b491bd37fd125983d161369b4ec2dc7c3531713a743382a75cfc"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/presentation-purity-visitors.test.js",
        "sha256": "c4d596c2cbaa2e181ca94e303345113118b53336d7703b8d85fdb0136a9359ad"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/public-entrypoint-only.test.js",
        "sha256": "8be56c0edffa9fd628197fc60a3baaec5d7f0a1d815388f8ad842ed719871e51"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/state-binding-selectors.test.js",
        "sha256": "2f10d810b47bd157402636fbb9481e1bc99adaa0cdcbb13cd8e7b23691860799"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/state-contracts.test.js",
        "sha256": "b4f307c7846f9f09aa877e7a1ea8a4224eadcc15b0fad4cfcbe5bcf3b986992b"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/state-policy-targets.test.js",
        "sha256": "72178b61ceef4ad94f67ca3933c51ee5d939651e3a574761bbbad41fe7fb1e26"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/ui-hook-placement.test.js",
        "sha256": "262d7a35bdc05ecf0e7b20aad68c9225b20847d8b183bc8641ec1567a9567b47"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/ui-local-state.test.js",
        "sha256": "86f2c90fbb28a44a4de5f95e1aa2295ae587a4879831e7cc201bb48159e02b11"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/architecture/zustand-subscriptions.test.js",
        "sha256": "554804121250dd77a37db8f24042d942032a84530db0870310f2775129e56872"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/core-io-recognizer.test.js",
        "sha256": "7a3bd4b696102cdb202f599047af30c5ba4a5fe5e4b788882d4b9db2d2dfb078"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/react/provider-adapter.test.js",
        "sha256": "50ce1df399e31cb3be65e1317ddab780498a5d1dff97fd45316313a37d687198"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/relative-imports/no-relative-internal-imports.test.js",
        "sha256": "475028f9ea5c910be986585e4efb3a13c96ad88d3effdc5298c2707092ecc0ff"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/relative-imports/relative-import-extension.test.js",
        "sha256": "95bc774cc59d523c4b39dd2eb25b44807eca5bd022ce716c2bc8338a8451c112"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/relative-imports/typescript-paths.test.js",
        "sha256": "13c85ba29b95db9108a6a76f1b38b83dc75134944d09e26e621a1a15ecc3a00c"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/tests/test-module-boundary.test.js",
        "sha256": "d3f9580ff9ec12e4a5ec345af89b65200804e8309aed10ffe7fe2a7a48cadcc1"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/types/no-types-types-file.test.js",
        "sha256": "71bb6cb1fdaf6eb6c1ab1c303437726905083af122d5cc45ed0598d23a460778"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/types/type-file-requires-export.test.js",
        "sha256": "e2e7f50f0845efa1ff54bafa509203b963b93604c99a1be4e9d318cb8c424e73"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/types/type-files-only.test.js",
        "sha256": "e1a9fe177b7020ea709e76f8ac22c0277edaee56536f6a56f25c55533a9d21b6"
      },
      {
        "path": "packages/analyzer/tests/eslint-rules/xstate/xstate.test.js",
        "sha256": "1bd7ba06d6d0f5d9ccfd59cdf6ff3f1a8b12454cb1306f43b73ae7e698c92c50"
      },
      {
        "path": "packages/analyzer/tests/extension/rules.test.js",
        "sha256": "e619701bf7e443aceaaf27957d31bbb7571dbaa165e0b986c95947a3c0d00180"
      },
      {
        "path": "packages/analyzer/tests/fixtures/eslint-rules/architecture/no-internal-reexports/packages/example/package.json",
        "sha256": "c5eed6c25e63bccfed56431eac595c0f6ef37ee79f7073c0baf7e1199c298e7c"
      },
      {
        "path": "packages/analyzer/tests/fixtures/eslint-rules/reference-policies/packages/other/package.json",
        "sha256": "63af11ec50f6e52c76a95e1775d687732464253cf902a188ec2f2b88d7e778d1"
      },
      {
        "path": "packages/analyzer/tests/fixtures/eslint-rules/reference-policies/packages/ui/package.json",
        "sha256": "ef9852be16db86d3138cd2c0d90bc45ed5b3a786f89a17ffce2ba4273f742c0f"
      },
      {
        "path": "packages/analyzer/tests/fixtures/eslint-rules/reference-policies/tsconfig.json",
        "sha256": "bc5a0e576416b3c10ab1abc7aa7e60db0553e3d5ffb95eda0456cf226cdbf8c1"
      },
      {
        "path": "packages/analyzer/tests/fixtures/policy-projection.json",
        "sha256": "44679ab2bcf643fd5d4d1f3e16b990f1c86b29fe4e8122e6f5c4b50d62c238d8"
      },
      {
        "path": "packages/analyzer/tests/fixtures/provider-pool-worker.js",
        "sha256": "bd6f584a3f173fbd1ba57fbc9e0872659cecfa09f432f32ee8c8502df8b0cc42"
      },
      {
        "path": "packages/analyzer/tests/fixtures/restructuring/projections.json",
        "sha256": "c0bc598cea9cea4812714b7c45f37a48cfef361ad8145274ea15d40f43c6cc22"
      },
      {
        "path": "packages/analyzer/tests/fixtures/shared/eslint-project/tsconfig.json",
        "sha256": "ff185723004026f9aa3ad5d6775a383188c81bf3e789fe0e863e4f40c3ba5acb"
      },
      {
        "path": "packages/analyzer/tests/helpers/link-workspace-node-modules.js",
        "sha256": "3494bcb85f2c30122ee6fdd6aeb550216a4bf4cc8d2e70f7ead0fc08b814c5ec"
      },
      {
        "path": "packages/analyzer/tests/providers/client-testing.test.js",
        "sha256": "31e470c45edb4825a3882fa404dcaf2623e9d4e7a1cefa89ac8cc13e1faf6e3d"
      },
      {
        "path": "packages/analyzer/tests/providers/decision-structure.test.js",
        "sha256": "7017db62e3f86ddf29dbb787ea151c42d5ee9c81a7066a86fc44e49272678d35"
      },
      {
        "path": "packages/analyzer/tests/providers/file-lines.test.js",
        "sha256": "83386a31ebd7c82733891a345eb6e11f64882b08a4c8f75b2a7c1064b81a6b36"
      },
      {
        "path": "packages/analyzer/tests/providers/knip-runtime.test.js",
        "sha256": "7337866aefcff03c2cd5ccf10aea6b09a07fcb752e00542747df073eecb073e6"
      },
      {
        "path": "packages/analyzer/tests/providers/knip.test.js",
        "sha256": "c74561bfdab9f35ef5a90f00e17b4317b798a9b13faf6bfab67160e5a61e53d1"
      },
      {
        "path": "packages/analyzer/tests/providers/library-dependencies.test.js",
        "sha256": "ee9b26f9e4dbb6d469829a3672a91a9e41cc4f4ba01196156447f77e345a9cec"
      },
      {
        "path": "packages/analyzer/tests/providers/port-adapter-observation.test.js",
        "sha256": "54c3a01958ccfd0c13e158914be3839e68dc6019ae5b04dcaaec4b0530ac3f24"
      },
      {
        "path": "packages/analyzer/tests/providers/r7-knip.test.js",
        "sha256": "f05f9d25a76d022f194231cbbddb8f90fa5f633432aff3f92c5ec7914cd22095"
      },
      {
        "path": "packages/analyzer/tests/providers/react-platform.test.js",
        "sha256": "c73dd4d2b3875747b04425ecd7575ac92f3fc2bcd7af5a2ffd8703345631205d"
      },
      {
        "path": "packages/analyzer/tests/providers/reference-structure.test.js",
        "sha256": "223dfb1b0a314f5d6e667b128949d9b10f67808fb5f4c6f7e6511c6c4fe50061"
      },
      {
        "path": "packages/analyzer/tests/providers/source-directory.test.js",
        "sha256": "7fd21ab8bbaa2787f1fd33af2672acb8603f6c35d6d463bdeda448d87ae712f3"
      },
      {
        "path": "packages/analyzer/tests/providers/styles.test.js",
        "sha256": "4b64799bd3cfab8749d28611f97c0dff29ebe78e738c6af3d0d3865da5714baf"
      },
      {
        "path": "packages/analyzer/tests/providers/test-only-public-exports.test.js",
        "sha256": "ff4d708c50a89f7a05b3e395293e40672d14dd9c79911fddc011de8fa3aa73a9"
      },
      {
        "path": "packages/analyzer/tests/providers/typecheck.test.js",
        "sha256": "716742c5d0c11673a6f652bb2e494885d45f3a2c1ac62e711af01b456768334c"
      },
      {
        "path": "packages/analyzer/tests/providers/workspace-graph.test.js",
        "sha256": "1fb99ca17c2a0fb396e83eb3e8108a03a5f3d849c29da094038fbc38a5c0a9ac"
      },
      {
        "path": "packages/analyzer/tests/providers/workspace-tools.test.js",
        "sha256": "272a9d4cab827c2618d845678e7c487d7d120db159eab0234d61e90a46815b4b"
      },
      {
        "path": "packages/analyzer/tests/repository/analysis-toolchain.test.js",
        "sha256": "72bc26c2379614958b6a223133695485d65c212d84b529037c71fa924924fef4"
      },
      {
        "path": "packages/analyzer/tests/repository/cs2-discovery-regressions.test.js",
        "sha256": "501468f6a5bb4ce43813c41ff9278a1a8dc9d2ba731efd1241a8aeea7bf59954"
      },
      {
        "path": "packages/analyzer/tests/repository/cs2-port-regressions.test.js",
        "sha256": "dae8efd2bb7cef51a7f7f0ee0151ce7964c66fe8b741c6ab0b72e2d73f0cee4f"
      },
      {
        "path": "packages/analyzer/tests/repository/fastify-facts.test.js",
        "sha256": "743acb4f5ef32f6a810ecb261cfbbc7a3dd6e8973f1e33ab1403c553bbfe747f"
      },
      {
        "path": "packages/analyzer/tests/repository/import-facts-cache.test.js",
        "sha256": "9835ca15dc03f659d39cf640d25ff87b26c393b8b105523f987f8ffb4e6c918b"
      },
      {
        "path": "packages/analyzer/tests/repository/import-origins.test.js",
        "sha256": "e843c8bb429c4e17575d4074e5e5d4934ad2ae042c2ba123235aec01361a0ab3"
      },
      {
        "path": "packages/analyzer/tests/repository/input-freshness.test.js",
        "sha256": "ac8e4348775f41057c958989fccd6c1797ff4808a0b355b7f5a2f07c51af6d67"
      },
      {
        "path": "packages/analyzer/tests/repository/migration-import-order.test.js",
        "sha256": "aed6562500b250056cd33ac710bb8b9047bb5c8bfc6b86fcb1c5a90509ca3ad9"
      },
      {
        "path": "packages/analyzer/tests/repository/migration-references.test.js",
        "sha256": "c8071b63cd0a8f14f6e965cf0bc1c75896d64ac8249ac0bacc13d38ae451c49b"
      },
      {
        "path": "packages/analyzer/tests/repository/module-specifier-paths.test.js",
        "sha256": "90a52dc2e576e04dd0469b729a6d71f43f6d6e46ffee48eb983002a71d990062"
      },
      {
        "path": "packages/analyzer/tests/repository/module-specifier-resolver-cache.test.js",
        "sha256": "873fb3f69b44f595e419014e2d05eb564da994516eecd801079330a39f6cf22a"
      },
      {
        "path": "packages/analyzer/tests/repository/monorepo-change-observation.test.js",
        "sha256": "2801d893abb7c8c2facbb073bc9c10f2b2f2bea43d49a17304dd1ba5409c4bdc"
      },
      {
        "path": "packages/analyzer/tests/repository/monorepo-migration-references.test.js",
        "sha256": "5e300656b2b7b51938ea3dd51e8c50cd2c05e344d1fecf924f3ba61eeb597cc2"
      },
      {
        "path": "packages/analyzer/tests/repository/package-contract-facts.test.js",
        "sha256": "57bafb02ad720402a7f64ceae4c9b1252432e3a73a784fb3a94ce1cb6a529788"
      },
      {
        "path": "packages/analyzer/tests/repository/package-declaration-facts.test.js",
        "sha256": "8cb2254bae3e1b6eaf79efc65256c112719000f831627d3e39bd7e8d6a14b3b9"
      },
      {
        "path": "packages/analyzer/tests/repository/package-inventory.test.js",
        "sha256": "c08719c2d01a8282eadd0c6d4b4b6e946792f0d60a2574f4a7809775600527ec"
      },
      {
        "path": "packages/analyzer/tests/repository/port-adapter-facts.test.js",
        "sha256": "a804a6e39390c75914817043728ff8f67973fd77ca24aa08a71bb57569f9ffa6"
      },
      {
        "path": "packages/analyzer/tests/repository/provider-pool.test.js",
        "sha256": "ec661599aff8a7408a1b30c74d54842a4e643b9e370a9833dc8f4e5a7280f782"
      },
      {
        "path": "packages/analyzer/tests/repository/resolver-context.test.js",
        "sha256": "4ccbbff1e1109605024ec219fbf68153aab3f35c009d6b381412a992f6ba1141"
      },
      {
        "path": "packages/analyzer/tests/repository/rule-application-context.test.js",
        "sha256": "f71d3d900498f2b91462996f241bfcd3646c1ebfa289ed2681e96d08f8845feb"
      },
      {
        "path": "packages/analyzer/tests/repository/server-effect-facts.test.js",
        "sha256": "78c04c8ad9119aaa7f721847653262ed582e18d1e09d12bb679abe3505f3a1f6"
      },
      {
        "path": "packages/analyzer/tests/repository/style-facts.test.js",
        "sha256": "635244c5cbd24065e3f3e9de02738f24342a70c8e3f873deff91cef6e07ec5e2"
      },
      {
        "path": "packages/analyzer/tests/repository/system-facts.test.js",
        "sha256": "c31ca2feadc1359f3c23eb1b5b50a01cb42142118310bfe00ef5d3ef2ab4aa2d"
      },
      {
        "path": "packages/analyzer/tests/repository/workspace-adoption.test.js",
        "sha256": "6e73f6f29690adc9a54e9c51a68b383fa4bde714321d0957ee2c5c4ec480b72b"
      },
      {
        "path": "packages/analyzer/tests/repository/workspace-resolution.test.js",
        "sha256": "ee51b7754543e219d9fe66f04808d615267cf809d4002ead98650b285df7215b"
      },
      {
        "path": "packages/analyzer/tests/support/create-config.js",
        "sha256": "cf5c322daf31a75337bf9abf7b2bf43d34d575175f55646c440c3c735de350d8"
      },
      {
        "path": "packages/analyzer/tests/support/explicit-fixture-config.js",
        "sha256": "582b51c5af6f3fc03ffff336f35d1a0f2020c4cb6ba6a6379dc21dd356528238"
      },
      {
        "path": "packages/analyzer/tests/support/fixture-path.js",
        "sha256": "fdf25ff0d8215959872f147b8c58c4db857b2e9e2c8411f34b183d69af166f56"
      },
      {
        "path": "packages/analyzer/tests/support/registry-rule.js",
        "sha256": "b4ffe0c139bae2a4d3072a5c580da7a6f2beb28064f22c36ecc5082e07586bb6"
      },
      {
        "path": "packages/analyzer/tests/testing/test-policy.test.js",
        "sha256": "d9ad65a746340d77f42051798a78533fb25be65f0971a0b5aeabe9e0e7adea60"
      },
      {
        "path": "packages/analyzer/tests/workspace/api-migration-plan.test.js",
        "sha256": "5877fd2e8769cf7938e05537464ed3f35e7c067259f3d58fd824663d810ad293"
      },
      {
        "path": "packages/analyzer/tests/workspace/apply-change-plan.test.js",
        "sha256": "92b65ca67a87e6332e37e74cde8e18d46ec58e6d9f74deaa6caae52831dcd2bf"
      },
      {
        "path": "packages/analyzer/tests/workspace/change-plan.test.js",
        "sha256": "2d5145d322b4518b6dfbdee437136cc991430b609c299c9fa43d35ffea61852b"
      },
      {
        "path": "packages/analyzer/tests/workspace/client-analysis.test.js",
        "sha256": "9b3fac83f161edb1fa626507f8e7b9e02516589c728c79e501134c0bc80d5fb5"
      },
      {
        "path": "packages/analyzer/tests/workspace/configure-architecture-plan.test.js",
        "sha256": "fdecbf3dd4264e0b9a339e39c496d85618b929036f870c14b7deba02820b2b0d"
      },
      {
        "path": "packages/analyzer/tests/workspace/configure-ports-plan.test.js",
        "sha256": "8390f2a4c352b70bab415f307e04db053d9c9122a9c3e09333c9ccdffc88250e"
      },
      {
        "path": "packages/analyzer/tests/workspace/configure-tests-plan.test.js",
        "sha256": "03df55048604727698481449c27d3ea0d01db06233f0a96971d30c067ef63636"
      },
      {
        "path": "packages/analyzer/tests/workspace/cs2-extension-regressions.test.js",
        "sha256": "05ec533e6eb2a38ffdedb73704c4c4ded4fa6ab7b9b2774a2d7e57809b2cfc31"
      },
      {
        "path": "packages/analyzer/tests/workspace/explicit-config-plans.test.js",
        "sha256": "500704d49b55fc5796569cbbfb5fd854ca4557705f8b0f4694af6d4d46e67ff5"
      },
      {
        "path": "packages/analyzer/tests/workspace/extension-check-analysis.test.js",
        "sha256": "6c81f4c00a51658ad067535dbd9675d56d1cb21a1e413056a867a8e3e9038921"
      },
      {
        "path": "packages/analyzer/tests/workspace/fastify-analysis.test.js",
        "sha256": "c97a3fbf12cf6e2be7081682c66e47eefdf1e671f88131842a867a77a234b6cb"
      },
      {
        "path": "packages/analyzer/tests/workspace/fastify-knip-facts.test.js",
        "sha256": "975889f8bb682085c73264d284102c7554714d3b61ba5f0e1526d2e50d9e0aa4"
      },
      {
        "path": "packages/analyzer/tests/workspace/global-state-library-plan.test.js",
        "sha256": "34074cf7b515f2809b05449505ff4ebf0ba37a86399b2d3f0bcd9acf53b60053"
      },
      {
        "path": "packages/analyzer/tests/workspace/knip-scaffold.test.js",
        "sha256": "a0e97b32bb295ef2f8a10034b01a861f0d65e7ee6779c5fcbb89a6ee2d0cdc54"
      },
      {
        "path": "packages/analyzer/tests/workspace/library-integration-plan.test.js",
        "sha256": "f85ee53ac8fe5309fbeae9785a3bd04c19bb2fa1a02a09f99a6d0db2deab0e9c"
      },
      {
        "path": "packages/analyzer/tests/workspace/migration-executor.test.js",
        "sha256": "51c943b3a79f39fb447be6b7897b5655d09e3602729b4210960718ac9b72ceb6"
      },
      {
        "path": "packages/analyzer/tests/workspace/preset-seed.test.js",
        "sha256": "b4642e742409d8eb4a3aa8c56bb62177e8949f571d8e6b5615ff9fc1f0647714"
      },
      {
        "path": "packages/analyzer/tests/workspace/react-seed.test.js",
        "sha256": "336794d28e91c3427da1d93e0084debc3e4395aee80ce1e540a917c370e4b2b7"
      },
      {
        "path": "packages/analyzer/tests/workspace/repository-root.test.js",
        "sha256": "1c492051b05cc99ef8c0825d3de4381a834d26cf9526ab24b2cc6994691ef007"
      },
      {
        "path": "packages/analyzer/tests/workspace/required-seed-files.test.js",
        "sha256": "d9e6c161a6df533aa3d58a3ff4eeaa14c8175e932a80ee5d363c396a6a5c5ef4"
      },
      {
        "path": "packages/analyzer/tests/workspace/safe-write.test.js",
        "sha256": "19b303663ff3fb115adb6e30f09337ee15b9aafd157bc0a4c5ccfc4eb178ab5c"
      },
      {
        "path": "packages/analyzer/tests/workspace/seed-project.test.js",
        "sha256": "de4651e84507cfe5d25b783aabf63c2e75aba181ab0c2f9ed264356d8bd73558"
      },
      {
        "path": "packages/analyzer/tests/workspace/seed-workspace.test.js",
        "sha256": "6d5c72bacd1f7769d646cf411262c115c8a92fe34e7fe3e90da0be399008fc7b"
      },
      {
        "path": "packages/analyzer/tests/workspace/server-analysis-controls.test.js",
        "sha256": "b01a57e45b383195e050ef7611277cf23ca31f6743005785242c288848db97a0"
      },
      {
        "path": "packages/analyzer/tests/workspace/server-analysis.test.js",
        "sha256": "572324a5f6c11e10960e1ba7fdb96a13195eafef9f2fe4498860a3f8408ad56f"
      },
      {
        "path": "packages/analyzer/tests/workspace/state-change-plan.test.js",
        "sha256": "490c229f7293f83307477a0cd1483def6f16d7dc654c0c0898db8271b2e3cdbf"
      },
      {
        "path": "packages/analyzer/tests/workspace/style-change-observation.test.js",
        "sha256": "39dc209c1fb6fb79783f74d46d7563e77b2e25a684c3a16486331cd971c57828"
      },
      {
        "path": "packages/analyzer/tests/workspace/sync-workspace.test.js",
        "sha256": "4388f1199318751c3846d7ec168e96b1b68f3fb1791523e20b8cbcf90519afba"
      },
      {
        "path": "packages/analyzer/tests/workspace/type-locality-ports.test.js",
        "sha256": "e136d3f7e5cf2328cad33efe5c441ea50d957319f265cc75d8dde105bb5c6e40"
      },
      {
        "path": "packages/analyzer/tests/workspace/workspace-client-lint.test.js",
        "sha256": "821430e3cf82b098fb25c43ac21f400ea834dcde867a4eb8cda38917385ea156"
      },
      {
        "path": "packages/analyzer/tests/workspace/workspace.test.js",
        "sha256": "a37af5e85c7b924afea66e46dc0cc9e00b7410cbfaccbf4d6612867a69db4dc4"
      },
      {
        "path": "packages/cli/bin/repoatlas.js",
        "sha256": "614e0f2d2552d31587ee37ed46948afd0818ffbabcd9ff276213c23d19470ad7"
      },
      {
        "path": "packages/cli/package.json",
        "sha256": "3a0baf0dbc7ee26a100e5eef8ac37ce3cde18c97b76fe19bfc3c790feca3ec0a"
      },
      {
        "path": "packages/cli/src/arguments.js",
        "sha256": "a94071a07731cf78e61ddca38ab21bdf223797c8a2d0ffaab9077d5e1ea6fa46"
      },
      {
        "path": "packages/cli/src/command-catalog.js",
        "sha256": "295cb3075ba4471d18193dff81fa1832ac1abb56b299c314ddd3129b3cc116b3"
      },
      {
        "path": "packages/cli/src/commands/apply.js",
        "sha256": "4923be5fc26f5934af5af8665cffadcf3b978cbe0d83093709249eebcec9e978"
      },
      {
        "path": "packages/cli/src/commands/architecture.js",
        "sha256": "7663b3a5b3d77084364a7f0a91387fc511a775cd3e4111c44835f11067a880b1"
      },
      {
        "path": "packages/cli/src/commands/config.js",
        "sha256": "31cd2c197d2417e5cb1ae84d91c39c39bf301b41dac95c91b42529bc5710dfe3"
      },
      {
        "path": "packages/cli/src/commands/inspect.js",
        "sha256": "5c00560896187214968bf77506e3a1811f41c5169833499024a974912c28ec0a"
      },
      {
        "path": "packages/cli/src/commands/plan.js",
        "sha256": "8e04fcccd0d57ff4f4d1052b98119887407845d9d1f4959aa934a7ea24650e8f"
      },
      {
        "path": "packages/cli/src/commands/rules.js",
        "sha256": "c7906b38ac54a56287ea31d4f40f79f5911025acb1393066a33696f012dd2532"
      },
      {
        "path": "packages/cli/src/commands/workspace.js",
        "sha256": "9d5f72e2fd16bbfe997023d75ce7d5740dd22403bfd6ef65303d79fdbce72248"
      },
      {
        "path": "packages/cli/src/presentation/decision-preview.js",
        "sha256": "cd18b6f6abdee19ec3eb20e037ee7d5347e543d90ecb50716431512d9273e652"
      },
      {
        "path": "packages/cli/src/presentation/diagnostics.js",
        "sha256": "418760c9c60ee3c70c0288a1354bf24450c1960a3c09fbb920a667880542f833"
      },
      {
        "path": "packages/cli/src/presentation/execution.js",
        "sha256": "477498fa3bdd46217859e1d3ccd4693bc631d5e34bf3cce2d7fe46113fedbcc1"
      },
      {
        "path": "packages/cli/src/presentation/help.js",
        "sha256": "bd7d97de5faefb3210727c40f1555535c3ea56e0a5407f664d4be99b07ffddc2"
      },
      {
        "path": "packages/cli/src/presentation/ports-and-adapters.js",
        "sha256": "a089820be52ae5458ca5b472558c4657c4a0e61302afb670467a995eef35a943"
      },
      {
        "path": "packages/cli/src/run-cli.js",
        "sha256": "8e5895abeeedb0b58e2e3fe3f03638ade97666c8ce18e6d8d635ac4abdb37130"
      },
      {
        "path": "packages/cli/tests/analysis-options.test.js",
        "sha256": "e47d98dd067d7b98264f6c0990a7d89f91a56d1a190dec4460e1d4779b8f1392"
      },
      {
        "path": "packages/cli/tests/analysis-outcome.test.js",
        "sha256": "a8beb48058a20d22eb9cae144c0daa0ea78de8fbdd77e6c777b3865061ac0ecc"
      },
      {
        "path": "packages/cli/tests/analysis-preflight.test.js",
        "sha256": "718540e70b61c675c73bb9dcf358fc276c4ca726c93b1c534a53783a975c3216"
      },
      {
        "path": "packages/cli/tests/analysis-signal.test.js",
        "sha256": "7d3377d3d2f3671ff0e73a31d187c047d4d0364c28722f9eeeee0e1a74fac69d"
      },
      {
        "path": "packages/cli/tests/api-migration.test.js",
        "sha256": "e6bf383de08e4bd76efda44812e481eea972934dca395318c68d9861dff07488"
      },
      {
        "path": "packages/cli/tests/apply.test.js",
        "sha256": "fde9a78d4d9972abdc415d1c30b57156eb920dd4226ef872a3d94fe2dcc1b7b5"
      },
      {
        "path": "packages/cli/tests/architecture-commands.test.js",
        "sha256": "8bf37c992f94b8d44913365fe5f3299d56971c43c03f64cf717f6b1401b4ea2b"
      },
      {
        "path": "packages/cli/tests/config-proposal.test.js",
        "sha256": "b7565a79d81e9d24d09070a1e31e853371bc89795148e1438d93676f6a16b635"
      },
      {
        "path": "packages/cli/tests/decision-commands.test.js",
        "sha256": "baefb9151ed4353a176455de381bf2ee2712a3d8b05fc7af774b35677d658c4d"
      },
      {
        "path": "packages/cli/tests/decision-preview.test.js",
        "sha256": "5c8a63b0a63d56ed90f1b3262f45cc949c447d16b513379df43c65188677824f"
      },
      {
        "path": "packages/cli/tests/execution-presentation.test.js",
        "sha256": "7e48579787ec212f00b18febfe8ee55f9bf1f14b49c4f89bbecaab43c24e694d"
      },
      {
        "path": "packages/cli/tests/help.test.js",
        "sha256": "aa1a92f5383c60b6f15470331be11f1cfa72adea04d75d61b902fee451c064c2"
      },
      {
        "path": "packages/cli/tests/helpers/react-platform-fixture.js",
        "sha256": "970b3c962468a6cd941c8e28d797c68db82fe328e7538a99bf96d2bca3275bdd"
      },
      {
        "path": "packages/cli/tests/helpers/seed-provider-outcome.js",
        "sha256": "29dd4468efa63a3d5413ac0307f801ae36096146ae2cad2fda5b7313d6f3766d"
      },
      {
        "path": "packages/cli/tests/inspect.test.js",
        "sha256": "a194f7ea8f7b705f6de36e46d1dd522a64bbeed46e663fb8456c2396e009e534"
      },
      {
        "path": "packages/cli/tests/plan.test.js",
        "sha256": "f572f1309913032aac75e1a38369c66829f9442a77efcf18e25526ed48fc3543"
      },
      {
        "path": "packages/cli/tests/ports-and-adapters-presentation.test.js",
        "sha256": "fc9ea69191e8f8e7d977048e4017e57b9031f9e358a36c2b731095c183158061"
      },
      {
        "path": "packages/cli/tests/react-seed.test.js",
        "sha256": "0779432e42f4d55ce8d06f0471b46f67b893d069af75eddfee0fbfffdcfdf92b"
      },
      {
        "path": "packages/cli/tests/reference-empty-config.test.js",
        "sha256": "d986d5a84c754459b1e8eb53c4559bf8180f329fdb37aa15814544737dc610ed"
      },
      {
        "path": "packages/cli/tests/repoatlas.test.js",
        "sha256": "4371e7eb8bf39efee97c2ca87b769a36411f1925e6fbc43b26d0e335b2d375ee"
      },
      {
        "path": "packages/cli/tests/repository-seed.test.js",
        "sha256": "dfdb9a8d26e1e35a7ac8f65b666c405452138f91b517d1eae98534fdcec9e86b"
      },
      {
        "path": "packages/cli/tests/seed-design.test.js",
        "sha256": "5c8e86cbcfa5f263d32a83a56599c137e3bf4f9cee3041526214e6438106c25e"
      },
      {
        "path": "packages/cli/tests/seed-presets.test.js",
        "sha256": "05221705e74000dc841b7c97749fbf87ee94f360df809d51b2d890948d5a71f1"
      },
      {
        "path": "packages/cli/tests/selector-rule-inspection.test.js",
        "sha256": "306fbf05cf0ff744be528d3aebe0c94b0500a9cc7084c5587e304bccbd9521b8"
      },
      {
        "path": "packages/cli/tests/server-seed.test.js",
        "sha256": "3ff04afdae029e176ccde351eb62cf0dcab751c539b816f9f5c295c70544456c"
      },
      {
        "path": "packages/cli/tests/system-seed.test.js",
        "sha256": "a996bcc504a5e85b8581dfb818773b765b997c72d0334922c5f284bade235155"
      }
    ],
    "sha256": "84e20840f8fa773be5ee74da07bb30e14d862461df1fd0394a548de8ad89d9d8"
  },
  "limits": [
    "Historical application tests and full checks were not rerun.",
    "Minimal helper inputs demonstrate dispatch failure, not full installed consumer acceptance.",
    "Only reported files under configured reports were adopted; referenced /tmp logs and ignored consumer tmp/ files were not copied or validated.",
    "48 already archived files have matching source hashes, required metadata and RA links; their substantive evaluations were preserved.",
    "Existing missing target in archive/2026-11-04-product-boundaries.md: ../../../docs/architecture/product-boundaries-audit.md; historical original SRC-0043 was already recorded unavailable. No substitute was guessed."
  ]
}
