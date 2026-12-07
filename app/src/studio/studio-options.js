"use strict";
// Tells stage/content.js it runs in Kei Studio: its own choice of work, the Universal Renderer only.
window.KeiContentOptions = Object.freeze({ studio: true });
// No official stage in Studio: content.js answers for the stage (its facade), so KeiBindings drives the work as in Kei.
window.KeiCharacterStage ??= Object.freeze({ get: () => null });
