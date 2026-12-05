/**
 * Public API of the brain package, for other tools (such as brain-creator).
 * Depend only on what is exported here.
 */
export { LINK_FILE, type ProjectLink, readProjectLink, resolveBrain, type BrainResolution } from "./config.js";
export { inspect, type BrainStatus, type BrainState } from "./status.js";
export { BrainStore, type DocFilter } from "./store.js";
export { validateBrain, type ValidationIssue } from "./validate.js";
export { FORMAT_VERSION, MANIFEST_DIR, isBrain, readManifest, type Manifest } from "./format/manifest.js";
export { DOC_TYPES, STATUSES, ORIGINS, type DocType, type Frontmatter, type BrainDocument } from "./format/model.js";
export { resolveInside, toPosix } from "./fs-utils.js";
export { readPackageFile, stripTitle } from "./find-up.js";
