/**
 * API pública do pacote cerebro, para outras ferramentas (como o
 * brain-creator). Dependa só do que está exportado aqui.
 */
export { CONFIG_FILE, type ProjectConfig, readProjectConfig, resolveBrain, type BrainResolution } from "./config.js";
export { inspect, type BrainStatus, type Situacao } from "./status.js";
export { BrainStore, type DocFilter } from "./store.js";
export { validateBrain, type ValidationIssue } from "./validate.js";
export { FORMAT_VERSION, MANIFEST_DIR, isBrain, readManifest, type Manifest } from "./formato/manifesto.js";
export { DOC_TYPES, STATUSES, ORIGINS, type DocType, type Frontmatter, type BrainDocument } from "./formato/model.js";
export { resolveInside, toPosix } from "./fs-utils.js";
export { readPackageFile, stripTitle } from "./find-up.js";
